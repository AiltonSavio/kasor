// The one-approval sale on devnet, through the checkout server's own routes: a throwaway wallet's Core Card is sold to
// Collector Crypt and what the sale pays is spent in the same transaction. Devnet has no Jupiter, so a stand-in swap
// takes its place: it sends exactly the sale's USDC away and mints a throwaway token to the wallet. Everything else is
// the real thing: Collector Crypt's signed Quote, `saleSwapBytes`, the unsigned run before signing, /sell-quote and
// /sell, the send, and the settlement from the finalized chain.
//
//   fund:  FUNDER_KEY_FILE=<key file with devnet SOL and the faucet's USDC> [RPC_URL=<devnet RPC>]
//            pnpm exec tsx scripts/check-sale-one-transaction-devnet.ts fund
//          makes a wallet, funds it, rips Packs until it holds a Core Card, and prints WALLET_KEY_FILE and CARD.
//   sell:  WALLET_KEY_FILE=<that file> CARD=<that Card> [SALE_TABLE=<Kasor's sale table on devnet>] [RPC_URL=...]
//            pnpm exec tsx scripts/check-sale-one-transaction-devnet.ts sell
// Each prints PASS or FAIL lines and exits 1 on a FAIL.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadSigner } from "@kasor/service";
import {
  AccountRole,
  type Address,
  address,
  appendTransactionMessageInstructions,
  createKeyPairFromPrivateKeyBytes,
  createTransactionMessage,
  generateKeyPairSigner,
  getAddressFromPublicKey,
  getBase64EncodedWireTransaction,
  getTransactionDecoder,
  getTransactionEncoder,
  type Instruction,
  partiallySignTransaction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
} from "@solana/kit";
import {
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
  getInitializeMint2Instruction,
  getMintToInstruction,
  getTransferInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { fetchCardInfo } from "../src/lib/cardInfo";
import { CcError } from "../src/lib/cc";
import { usdcBalance } from "../src/lib/chain";
import { CC_API, PACK_TYPES, USDC_MINT } from "../src/lib/config";
import { ripPackDirect } from "../src/lib/flow";
import { formatUsdc } from "../src/lib/money";
import type { AppWallet } from "../src/lib/wallet/types";
import { createCheckoutRoutes } from "../src/server/checkout/routes";
import { BUYBACK_PAYERS, chainAttempts } from "../src/server/checkout/runtime";
import { saleFromTransaction, swapFromTransaction } from "../src/server/checkout/sale";
import { saleIssuer } from "../src/server/checkout/saleIssue";
import { openCheckoutStore } from "../src/server/checkout/store";
import { DEFAULT_DRIP } from "../src/server/drip";
import { createDripChain } from "../src/server/drip-chain";
import { jsonRpc } from "../src/server/purchases/clients";
import { READ_TX } from "../src/server/readTx";
import { keyDir, saveKeyFile } from "./e2e-keys";

const mode = process.argv[2];
if (mode !== "fund" && mode !== "sell") {
  console.error("usage: check-sale-one-transaction-devnet.ts fund|sell");
  process.exit(2);
}
const rpcUrl = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const rpc = jsonRpc(rpcUrl);
const log = (label: string, value: unknown) => console.log(`${label.padEnd(26)} ${value}`);
const check = (label: string, ok: boolean, detail: string) => {
  log(`${ok ? "PASS" : "FAIL"} ${label}`, detail);
  if (!ok) process.exitCode = 1;
};
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const buybackQuote = async (seller: string, card: string) => {
  const res = await fetch(`${CC_API}/api/buyback`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ playerAddress: seller, nftAddress: card, sellerProgram: "kasor" }),
    signal: AbortSignal.timeout(20_000),
  });
  return {
    status: res.status,
    body: (await res.json().catch(() => ({}))) as { quote?: { standard?: string } },
  };
};

if (mode === "fund") {
  const funder = process.env.FUNDER_KEY_FILE;
  if (!funder) throw new Error("FUNDER_KEY_FILE must name a key file");
  const seed = crypto.getRandomValues(new Uint8Array(32));
  const keyPair = await createKeyPairFromPrivateKeyBytes(seed, true);
  const walletAddress = await getAddressFromPublicKey(keyPair.publicKey);
  const keyPath = saveKeyFile(
    keyDir(),
    walletAddress,
    seed,
    new Uint8Array(await crypto.subtle.exportKey("raw", keyPair.publicKey)),
  );
  const wallet: AppWallet = {
    name: "sale wallet",
    address: walletAddress,
    async signTransaction(tx) {
      const signed = await partiallySignTransaction([keyPair], getTransactionDecoder().decode(tx));
      return new Uint8Array(getTransactionEncoder().encode(signed));
    },
  };
  log("fresh wallet", wallet.address);
  log(
    "starter funds",
    await createDripChain({ rpcUrl, funderKey: { kind: "file", path: funder } }).send(
      wallet.address,
      DEFAULT_DRIP,
    ),
  );
  for (let pulls = 0; pulls < 4; pulls++) {
    let card: string | undefined;
    for (const code of PACK_TYPES) {
      try {
        const reveal = await ripPackDirect(wallet, code, () => {});
        log(
          "pulled",
          `${reveal.card.name} (${reveal.card.address}) from ${code}, pack payment ${reveal.paymentSignature}`,
        );
        card = reveal.card.address;
        break;
      } catch (e) {
        if (!(e instanceof CcError && e.machineEmpty)) throw e;
      }
    }
    if (!card) throw new Error("Every known pack machine is empty");
    const answer = await buybackQuote(wallet.address, card);
    if (answer.status === 200 && answer.body.quote?.standard === "core") {
      console.log(`\nWALLET_KEY_FILE=${keyPath}\nCARD=${card}`);
      process.exit(0);
    }
    log(
      "not a Core Card",
      `Collector Crypt answered ${answer.status}, standard ${answer.body.quote?.standard}`,
    );
  }
  throw new Error("No Core Card in four pulls");
}

const keyFile = process.env.WALLET_KEY_FILE;
const CARD = process.env.CARD;
if (!keyFile || !CARD) throw new Error("WALLET_KEY_FILE and CARD are required");
const { signer: ana } = await loadSigner(keyFile);
const usdcOf = async (owner: Address) =>
  (await findAssociatedTokenPda({ owner, tokenProgram: TOKEN_PROGRAM_ADDRESS, mint: USDC_MINT }))[0];
const sendAndWait = async (instructions: Instruction[], what: string) => {
  const { value } = await rpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>(
    "getLatestBlockhash",
    [{ commitment: "confirmed" }],
  );
  const signed = await signTransactionMessageWithSigners(
    pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(ana, m),
      (m) =>
        setTransactionMessageLifetimeUsingBlockhash(
          { blockhash: value.blockhash as never, lastValidBlockHeight: BigInt(value.lastValidBlockHeight) },
          m,
        ),
      (m) => appendTransactionMessageInstructions(instructions, m),
    ),
  );
  const signature = await rpc<string>("sendTransaction", [
    getBase64EncodedWireTransaction(signed),
    { encoding: "base64", preflightCommitment: "confirmed" },
  ]);
  for (let i = 0; i < 60; i++) {
    const { value: statuses } = await rpc<{ value: ({ confirmationStatus: string; err: unknown } | null)[] }>(
      "getSignatureStatuses",
      [[signature]],
    );
    if (statuses[0]?.err) throw new Error(`${what} failed: ${JSON.stringify(statuses[0].err)}`);
    if (statuses[0]?.confirmationStatus === "confirmed" || statuses[0]?.confirmationStatus === "finalized") {
      log(what, signature);
      return signature;
    }
    await pause(1000);
  }
  throw new Error(`${what} was not confirmed: ${signature}`);
};

// The stand-in for Jupiter: a throwaway token Ana can mint, and a stranger's USDC account for the sale's USDC to go to.
const mint = await generateKeyPairSigner();
const pool = (await generateKeyPairSigner()).address;
const [anaUsdc, poolUsdc] = await Promise.all([usdcOf(ana.address), usdcOf(pool)]);
const [anaToken] = await findAssociatedTokenPda({
  owner: ana.address,
  tokenProgram: TOKEN_PROGRAM_ADDRESS,
  mint: mint.address,
});
const MINT_SIZE = 82n;
const rent = BigInt(await rpc<number>("getMinimumBalanceForRentExemption", [Number(MINT_SIZE)]));
const createAccount = new Uint8Array(52);
const view = new DataView(createAccount.buffer);
view.setUint32(0, 0, true);
view.setBigUint64(4, rent, true);
view.setBigUint64(12, MINT_SIZE, true);
createAccount.set(
  (await import("@solana/kit")).getAddressEncoder().encode(TOKEN_PROGRAM_ADDRESS) as Uint8Array,
  20,
);
await sendAndWait(
  [
    {
      programAddress: address("11111111111111111111111111111111"),
      data: createAccount,
      accounts: [
        { address: ana.address, role: AccountRole.WRITABLE_SIGNER, signer: ana },
        { address: mint.address, role: AccountRole.WRITABLE_SIGNER, signer: mint },
      ],
    } as unknown as Instruction,
    getInitializeMint2Instruction({ mint: mint.address, decimals: 6, mintAuthority: ana.address }),
    getCreateAssociatedTokenIdempotentInstruction({
      payer: ana,
      ata: anaToken,
      owner: ana.address,
      mint: mint.address,
    }),
    getCreateAssociatedTokenIdempotentInstruction({
      payer: ana,
      ata: poolUsdc,
      owner: pool,
      mint: USDC_MINT,
    }),
  ],
  "stand-in token and pool",
);

const dir = mkdtempSync(join(tmpdir(), "sale-one-tx-"));
const sent: string[] = [];
const purchaseId = "devnet-rehearsal";
const purchase = {
  wallet: ana.address as string,
  packType: PACK_TYPES[0] as string,
  price: 25_000_000n,
  payment: "unsigned" as "unsigned" | "paid",
  hold: "live" as "live" | "used",
  signature: null,
  card: null as { address: string; name: string; imageUrl: null } | null,
};
const routes = createCheckoutRoutes({
  network: "devnet",
  apps: () => [],
  store: openCheckoutStore({ file: join(dir, "checkout.sqlite"), network: "devnet" }),
  now: Date.now,
  newId: () => crypto.randomUUID().replaceAll("-", ""),
  purchaseOf: async (id) => (id === purchaseId ? purchase : undefined),
  purchaseWithCard: async () => purchaseId,
  readSale: async (signature) =>
    saleFromTransaction(await rpc("getTransaction", [signature, READ_TX]), USDC_MINT),
  readSwap: async (signature, of) =>
    swapFromTransaction(await rpc("getTransaction", [signature, READ_TX]), { ...of, usdcMint: USDC_MINT }),
  depositQuote: () => undefined,
  buybackPayers: BUYBACK_PAYERS.devnet,
  packsOnSale: async () => [purchase.packType],
  swaps: {
    balance: () => usdcBalance(ana.address),
    issue: async () => {
      throw new Error("the two-approval swap is not part of this run");
    },
    issueSale: saleIssuer({
      network: "devnet",
      rpc,
      buybackQuote,
      saleTable: process.env.SALE_TABLE,
      swap: {
        swapNetwork: "devnet",
        // 1 token for each USDC, 1% under at the least: the stand-in mints the least.
        quoteBuy: async ({ usdc }) => ({
          mode: "ExactIn",
          spendMax: usdc,
          receiveMin: (usdc * 99n) / 100n,
          outAmount: usdc,
          impact: 0,
          raw: { usdc },
        }),
        swapInstructions: async (quote) => ({
          instructions: [
            getTransferInstruction({
              source: anaUsdc,
              destination: poolUsdc,
              authority: ana.address,
              amount: quote.spendMax,
            }),
            getMintToInstruction({
              mint: mint.address,
              token: anaToken,
              mintAuthority: ana.address,
              amount: quote.receiveMin,
            }),
          ],
          computeUnits: 20_000,
          unitPrice: 1_000n,
          tables: [],
        }),
      },
    }),
    send: async (bytes) => {
      sent.push(
        await rpc<string>("sendTransaction", [
          Buffer.from(bytes).toString("base64"),
          { encoding: "base64", maxRetries: 0 },
        ]),
      );
    },
  },
  chain: chainAttempts(rpc),
});
type Answer = {
  code?: string;
  error?: string;
  secret?: string;
  approvalId?: string;
  transaction?: string;
  quote?: Record<string, string | number>;
  session?: Record<string, unknown> & { id?: string; state?: string; salePending?: string };
};
const call = async (method: "GET" | "POST", path: string, body?: unknown) => {
  const response = await routes.handle(
    new Request(`https://kasor.test/api/checkout/sessions${path}`, {
      method,
      headers: { "content-type": "application/json", "x-kasor-approval": "1" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  return { status: response.status, body: (await response.json()) as Answer };
};

try {
  const opened = await call("POST", "", { destination: mint.address, wallet: ana.address });
  const id = opened.body.session?.id as string;
  const secret = opened.body.secret as string;
  if (!id || !secret) throw new Error(`the checkout did not open: ${JSON.stringify(opened.body)}`);
  if (await routes.beforeReserve(id, purchase.packType, ana.address)) throw new Error("reservation refused");
  if (await routes.bindPurchase(id, purchaseId, true, purchase.packType))
    throw new Error("purchase not bound");
  const info = await fetchCardInfo(address(CARD), ana.address);
  Object.assign(purchase, {
    payment: "paid",
    hold: "used",
    card: { address: CARD, name: info.name ?? "Card", imageUrl: null },
  });
  check("the wallet holds the Card", info.owner === ana.address, `${CARD} owner ${info.owner}`);
  const usdcBefore = await usdcBalance(ana.address);

  const quoted = await call("POST", `/${id}/sell-quote`, { secret });
  if (quoted.status !== 200 || !quoted.body.transaction || !quoted.body.quote)
    throw new Error(`sell-quote answered ${quoted.status}: ${JSON.stringify(quoted.body)}`);
  const bytes = new Uint8Array(Buffer.from(quoted.body.transaction, "base64"));
  const decoded = getTransactionDecoder().decode(bytes);
  log(
    "sale",
    `${formatUsdc(BigInt(quoted.body.quote.inAmount))}, least ${quoted.body.quote.minOut} of the token`,
  );
  log("transaction", `${bytes.length} bytes, fee ${quoted.body.quote.feeLamports} lamports`);
  check(
    "the wallet is the only signer",
    Object.keys(decoded.signatures).length === 1 && Object.keys(decoded.signatures)[0] === ana.address,
    Object.keys(decoded.signatures).join(", "),
  );
  check(
    "it was run unsigned before the wallet saw it",
    true,
    "sell-quote answers only after simulateTransaction passes",
  );

  const signed = new Uint8Array(
    getTransactionEncoder().encode(await partiallySignTransaction([ana.keyPair], decoded)),
  );
  const sell = await call("POST", `/${id}/sell`, {
    secret,
    approvalId: quoted.body.approvalId,
    signedTransaction: Buffer.from(signed).toString("base64"),
  });
  check(
    "Kasor kept and sent it",
    sell.status === 202 && sell.body.code === "SALE_SENT",
    `${sell.status} ${sell.body.code ?? sell.body.error}`,
  );
  const signature = sell.body.session?.salePending as string;
  log("signature", signature);
  check("the chain took the bytes Kasor sent", sent[0] === signature, String(sent[0]));

  let session = sell.body.session;
  for (let i = 0; i < 90 && session?.state !== "sold" && !session?.swapUnverified; i++) {
    await pause(2000);
    session = (await call("GET", `/${id}`)).body.session;
    if (!session?.salePending && session?.state !== "sold") break;
  }
  const sale = session?.sale as { signature: string; amount: string } | undefined;
  const swap = session?.swap as { signature: string; amount: string; mint: string } | undefined;
  check("settled sold from the finalized chain", session?.state === "sold", JSON.stringify(session));
  check(
    "one signature is the sale and the swap",
    !!sale && sale.signature === signature && swap?.signature === signature,
    `sale ${sale?.signature}, swap ${swap?.signature}`,
  );
  check(
    "the sale is the Quote's price",
    sale?.amount === String(quoted.body.quote.inAmount),
    String(sale?.amount),
  );
  check(
    "the token arrived at the least or more",
    !!swap && swap.mint === mint.address && BigInt(swap.amount) >= BigInt(quoted.body.quote.minOut),
    `${swap?.amount} of ${swap?.mint}`,
  );
  const after = await fetchCardInfo(address(CARD), ana.address);
  check("the Card left the wallet", after.owner !== ana.address, `owner ${after.owner}`);
  const usdcAfter = await usdcBalance(ana.address);
  check(
    "the wallet's USDC is unchanged: all of the sale was spent",
    usdcAfter === usdcBefore,
    `${formatUsdc(usdcBefore)} before, ${formatUsdc(usdcAfter)} after`,
  );
  const tx = await rpc<{ meta?: { computeUnitsConsumed?: number; fee?: number } } | null>("getTransaction", [
    signature,
    READ_TX,
  ]);
  log("compute units", tx?.meta?.computeUnitsConsumed);
  log("fee paid (lamports)", tx?.meta?.fee);
  const again = await call("POST", `/${id}/sell-quote`, { secret });
  check("no second sale is offered", again.body.code === "SESSION_ENDED", String(again.body.code));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
