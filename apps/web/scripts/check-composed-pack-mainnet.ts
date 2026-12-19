// Mainnet, read-only: does a $25 Pack's composed payment run with a real Jupiter swap in front? For a public holder
// of each token, the script takes a live quote, builds the one transaction (`composer`, `composePackPayment`) around a
// payment of the vault's shape to the vault's real treasury account, and simulates it on mainnet unsigned. Nothing is
// reserved, signed or sent, and no Pack is behind the memo: this proves the swap and the transfer run together and
// that every account loaded from Jupiter's lookup tables is the one the swap named. It cannot prove the vault opens
// such a Pack.
//   [MAINNET_RPC_URL=<a mainnet RPC>] [HOLDERS=<mint>:<wallet>,...] [ONLY=fartcoin] NEXT_PUBLIC_NETWORK=mainnet \
//     pnpm exec tsx scripts/check-composed-pack-mainnet.ts
// PASS per token: the simulation ends without an error and the treasury account holds 25 USDC more.

import {
  AccountRole,
  type Address,
  address,
  appendTransactionMessageInstructions,
  type Blockhash,
  compileTransaction,
  createTransactionMessage,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  getTransactionEncoder,
  type Instruction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { parseLookupTable } from "../src/lib/lookupTable";
import { composer, fitPackSwap } from "../src/lib/packOneApproval";
import { quoteBuy, quoteSwap, SwapRefused, swapInstructions } from "../src/lib/tokenSwap";

const RPC = process.env.MAINNET_RPC_URL ?? "https://api.mainnet-beta.solana.com";
const USDC = address("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
/** The vault's mainnet treasury account for USDC, as the purchase server knows it. */
const TREASURY = address("D9CEogjHA6CpS12F8St9zpSco7pQKJB5uR1RqDsuzQZk");
const PRICE = 25_000_000n;

/** Public wallets that hold the token, some SOL and no USDC, found by hand from each token's largest accounts. */
const HOLDERS: [name: string, mint: string, wallet: string][] = [
  [
    "Fartcoin",
    "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump",
    "Bb7H8QK6CQsmkfrcA5vULesS1RmegWosgkrrYyd1UEpv",
  ],
  [
    "TWO (thin, pump.fun)",
    "7jHGjfwer6d7eMjvPuHJdxpRxsQk7TDZ7BxVyHEFpump",
    "2FzvoBDxMa6Za2mhiduW81JiCvnutMEdK4L2BnA7ZJNc",
  ],
  ...(process.env.HOLDERS?.split(",").map((pair): [string, string, string] => {
    const [mint, wallet] = pair.split(":");
    if (!mint || !wallet) throw new Error("HOLDERS is <mint>:<wallet>, comma-separated");
    return [mint.slice(0, 6), mint, wallet];
  }) ?? []),
];
const only = process.env.ONLY?.toLowerCase().split(",");

// biome-ignore lint/suspicious/noExplicitAny: loose JSON from the RPC
async function rpc(method: string, params: unknown): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(RPC, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const body = (await res.json().catch(() => ({}))) as { result?: unknown; error?: { code?: number } };
    if ((res.status === 429 || body.error?.code === 429) && attempt < 6) {
      await new Promise((r) => setTimeout(r, 2500 * (attempt + 1)));
      continue;
    }
    if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error)}`);
    return body.result;
  }
}

const deps = {
  swapInstructions,
  async loadLookupTables(tables: Address[]) {
    if (!tables.length) return {};
    const { value } = await rpc("getMultipleAccounts", [tables, { encoding: "base64" }]);
    return Object.fromEntries(
      tables.map((table, i) => [
        table,
        value[i] ? parseLookupTable(new Uint8Array(Buffer.from(value[i].data[0], "base64"))) : [],
      ]),
    ) as Record<Address, Address[]>;
  },
  blockhash: async () =>
    (await rpc("getLatestBlockhash", [{ commitment: "confirmed" }])).value.blockhash as Blockhash,
};

/** A payment as the vault issues one, for this wallet, to the vault's real treasury: no Pack is behind its memo. */
async function issuedFor(player: Address): Promise<Uint8Array> {
  const [source] = await findAssociatedTokenPda({
    owner: player,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: USDC,
  });
  const transfer = new Uint8Array(10);
  transfer[0] = 12;
  new DataView(transfer.buffer).setBigUint64(1, PRICE, true);
  transfer[9] = 6;
  const budget = address("ComputeBudget111111111111111111111111111111");
  const instructions: Instruction[] = [
    { programAddress: budget, data: Uint8Array.from([2, 0x80, 0x38, 1, 0]) },
    {
      programAddress: address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"),
      data: new TextEncoder().encode(`check-00000000-0000-4000-8000-000000000000:open:v0:${"0".repeat(64)}`),
    },
    {
      programAddress: TOKEN_PROGRAM_ADDRESS,
      data: transfer,
      accounts: [
        { address: source, role: AccountRole.WRITABLE },
        { address: USDC, role: AccountRole.READONLY },
        { address: TREASURY, role: AccountRole.WRITABLE },
        { address: player, role: AccountRole.READONLY_SIGNER },
        { address: player, role: AccountRole.READONLY_SIGNER },
      ],
    },
    { programAddress: budget, data: Uint8Array.from([3, 0x20, 0x4e, 0, 0, 0, 0, 0, 0]) },
  ];
  const message = pipe(
    createTransactionMessage({ version: "legacy" }),
    (m) => setTransactionMessageFeePayer(TREASURY, m),
    (m) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: "11111111111111111111111111111111" as Blockhash, lastValidBlockHeight: 0n },
        m,
      ),
    (m) => appendTransactionMessageInstructions(instructions, m),
  );
  return new Uint8Array(getTransactionEncoder().encode(compileTransaction(message)));
}

const usdcIn = async (account: Address): Promise<bigint> =>
  BigInt((await rpc("getTokenAccountBalance", [account, { commitment: "confirmed" }])).value.amount);

let passed = 0;
let asked = 0;
for (const [name, mint, wallet] of HOLDERS) {
  if (only && !only.some((word) => name.toLowerCase().includes(word))) continue;
  asked++;
  const player = address(wallet);
  try {
    const held = await rpc("getTokenAccountsByOwner", [player, { mint }, { encoding: "jsonParsed" }]);
    const spendable = (
      held.value as { account: { data: { parsed: { info: { tokenAmount: { amount: string } } } } } }[]
    )
      .map((a) => BigInt(a.account.data.parsed.info.tokenAmount.amount))
      .reduce((a, b) => a + b, 0n);
    const estimate = (await quoteBuy({ outputMint: mint, usdc: PRICE })).outAmount;
    const fit = await fitPackSwap(
      { player, mint: USDC, price: PRICE },
      (maxAccounts) => quoteSwap({ inputMint: mint, spendable, short: PRICE, estimate, maxAccounts }),
      deps,
    );
    if (!fit.single) {
      console.log(`TWO   ${name}: no route fits one transaction; this token keeps two approvals`);
      continue;
    }
    const bytes = await composer(fit.quote, player, deps)(await issuedFor(player));
    const { messageBytes } = getTransactionDecoder().decode(bytes);
    const compiled = getCompiledTransactionMessageDecoder().decode(messageBytes);
    const first = ("instructions" in compiled ? compiled.instructions[0]?.data : undefined) as Uint8Array;
    const limit = new DataView(first.buffer, first.byteOffset).getUint32(1, true);
    const before = await usdcIn(TREASURY);
    const { value } = await rpc("simulateTransaction", [
      Buffer.from(bytes).toString("base64"),
      {
        sigVerify: false,
        replaceRecentBlockhash: true,
        commitment: "confirmed",
        encoding: "base64",
        accounts: { encoding: "jsonParsed", addresses: [TREASURY] },
      },
    ]);
    const after = BigInt(value.accounts?.[0]?.data?.parsed?.info?.tokenAmount?.amount ?? before);
    const logs = (value.logs ?? []) as string[];
    const ok = value.err === null && after - before === PRICE;
    if (ok) passed++;
    console.log(
      `${ok ? "PASS " : "FAIL "} ${name}: ${bytes.length} bytes, ${fit.quote.mode}, ` +
        `${value.unitsConsumed} units used of ${limit}, treasury ${after - before >= 0n ? "+" : ""}${after - before} USDC units` +
        (value.err ? `, error ${JSON.stringify(value.err)}` : ""),
    );
    if (!ok) console.log(logs.slice(-8).join("\n"));
  } catch (error) {
    if (!(error instanceof SwapRefused)) throw error;
    console.log(`NONE  ${name}: ${error.message}`);
  }
  await new Promise((r) => setTimeout(r, 2000));
}
console.log(`${passed} of ${asked} composed payments ran on mainnet, simulated`);
if (passed !== asked) process.exitCode = 1;
