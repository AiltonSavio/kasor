// A Card's sale and the swap of its USDC in one transaction (`saleSwapBytes`), against live mainnet: a real Card its
// winner still holds, Collector Crypt's Quote for it, Jupiter's routes. Read-only: the transaction is simulated without
// signatures; nothing is signed or sent.
//   MAINNET_RPC_URL=<a mainnet RPC with the DAS API> [SALE_TABLE=<Kasor's sale lookup table>] [ONLY=bonk,two]
//     NEXT_PUBLIC_NETWORK=mainnet pnpm exec tsx scripts/check-sale-one-transaction.ts
// GUARDS=1 simulates what a mainnet wallet signs instead: the unit limit raised to 460,000 and a Lighthouse assertion
// on the holder appended, which the checkout's rule for a wallet's additions must accept. GUARDS=front also puts a
// loaded accounts data limit in front of every issued instruction, as a wallet adding one may: the sale's signature
// check then sits one place later. GUARDS=between puts it right after the signature check instead, between it and the
// buyback that reads it.
// PASS: every token marked `one` sells and swaps in one transaction. A token marked `two` may not fit without the sale
// table (it then keeps two approvals), or may have no swap at this sale's size: both are only reported.
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@kasor/sdk";
import {
  type Address,
  address,
  getAddressDecoder,
  getCompiledTransactionMessageDecoder,
  getCompiledTransactionMessageEncoder,
  getTransactionDecoder,
  getTransactionEncoder,
} from "@solana/kit";
import { parseLookupTable } from "../src/lib/lookupTable";
import { parseSaleQuote, type SaleSwapDeps, SaleSwapUnfit, saleSwapBytes } from "../src/lib/saleSwap";
import { computeBudgetInstruction, quoteBuy, SwapRefused, swapInstructions } from "../src/lib/tokenSwap";
import { LIGHTHOUSE, walletAdditions } from "../src/server/checkout/walletAdditions";

const RPC = process.env.MAINNET_RPC_URL;
if (!RPC) throw new Error("MAINNET_RPC_URL (with the DAS API) is required");
const CC = "https://gacha.collectorcrypt.com";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SOL = "So11111111111111111111111111111111111111112";

const TOKENS: [name: string, mint: string, expected: "one" | "two"][] = [
  ["Bonk", "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", "one"],
  ["TWO (pump.fun, migrated)", "7jHGjfwer6d7eMjvPuHJdxpRxsQk7TDZ7BxVyHEFpump", "two"],
  ["PYUSD (Token-2022)", "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", "one"],
  ["SOL", SOL, "one"],
  ["MIHAO (Token-2022, pump.fun)", "4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump", "two"],
  ["DUO (pump.fun, on its curve)", "2hDtyfxPKrZgg9LwnM4GjNz5RNCSP2AhUJesDE9Qpump", "two"],
  ["TWO copy (thin market)", "42oBezPPxYGpzyMUSwyQXw5tTzCwnSdbvV9Wm5N2pump", "two"],
];
const only = process.env.ONLY?.toLowerCase().split(",");
const placed =
  process.env.GUARDS === "front" || process.env.GUARDS === "between" ? process.env.GUARDS : undefined;
const guards = process.env.GUARDS === "1" || placed !== undefined;

/** The issued bytes as a wallet signs them: a raised unit limit, and one assertion that the fee payer is a wallet. */
function withGuards(bytes: Uint8Array): Uint8Array {
  const tx = getTransactionDecoder().decode(bytes);
  const message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  if (message.version !== 0) throw new Error("the sale is not a version 0 transaction");
  const statics = message.staticAccounts.length;
  // Lighthouse joins the static accounts last, so every account loaded from a table moves up one place.
  const moved = (i: number) => (i >= statics ? i + 1 : i);
  const raised = computeBudgetInstruction(2, 460_000n).data;
  const [budget] = message.instructions;
  // The most the chain allows, so the setting moves the sale's instructions without limiting them.
  const loadedLimit = Uint8Array.of(4, 0, 0, 0, 4);
  const changed = {
    ...message,
    header: {
      ...message.header,
      numReadonlyNonSignerAccounts: message.header.numReadonlyNonSignerAccounts + 1,
    },
    staticAccounts: [...message.staticAccounts, address(LIGHTHOUSE)],
    instructions: [
      ...message.instructions.flatMap((ix, i) => {
        const setting = { programAddressIndex: budget.programAddressIndex, data: loadedLimit };
        const own = {
          ...ix,
          programAddressIndex: moved(ix.programAddressIndex),
          accountIndices: ix.accountIndices?.map(moved),
          data: i === 0 ? raised : ix.data,
        };
        if (placed === "front" && i === 0) return [setting, own];
        const check =
          message.staticAccounts[ix.programAddressIndex] === "Ed25519SigVerify111111111111111111111111111";
        if (placed === "between" && check) return [own, setting];
        return [own];
      }),
      // AssertAccountInfoMulti: owned by the System program, and no data.
      {
        programAddressIndex: statics,
        accountIndices: [0],
        data: Uint8Array.from(Buffer.from("06050203000001000000000000000000", "hex")),
      },
    ],
  };
  const signedAs = new Uint8Array(
    getTransactionEncoder().encode({
      ...tx,
      messageBytes: getCompiledTransactionMessageEncoder().encode(changed) as typeof tx.messageBytes,
    }),
  );
  const rule = walletAdditions(bytes, signedAs, "mainnet");
  if ("refused" in rule) throw new Error(`the checkout would refuse the wallet's additions: ${rule.refused}`);
  return signedAs;
}

// biome-ignore lint/suspicious/noExplicitAny: loose JSON from three services
type Json = Record<string, any>;
async function http(url: string, body?: unknown): Promise<{ status: number; body: Json }> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method: body ? "POST" : "GET",
      headers: { "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 429 && attempt < 6) {
      await new Promise((r) => setTimeout(r, 2500 * (attempt + 1)));
      continue;
    }
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Json };
  }
}
async function rpc(method: string, params: unknown) {
  const { body } = await http(RPC as string, { jsonrpc: "2.0", id: 1, method, params });
  if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error)}`);
  return body.result;
}
const now = () => Math.floor(Date.now() / 1000);

/** A Core Card its winner still holds, whose holder can pay the fee and a token account's rent. */
async function findCard(): Promise<{ card: Address; holder: Address }> {
  const listed = (await http(`${CC}/api/machines`)).body;
  const machines = (Array.isArray(listed) ? listed : (listed.data ?? listed.machines ?? [])) as {
    code: string;
  }[];
  for (const { code } of machines) {
    const winners = await http(`${CC}/api/getAllWinners?packType=${code}&count=40`);
    for (const w of winners.body.data ?? []) {
      const asset = await rpc("getAsset", { id: w.nft_address }).catch(() => undefined);
      const holder = asset?.ownership?.owner as string | undefined;
      if (!holder || asset.interface !== "MplCoreAsset") continue;
      if (((await rpc("getBalance", [holder])).value as number) < 20_000_000) continue;
      const answer = await http(`${CC}/api/buyback`, {
        playerAddress: holder,
        nftAddress: w.nft_address,
        sellerProgram: "kasor",
      });
      if (answer.status === 200 && answer.body.quote?.standard === "core")
        return { card: address(w.nft_address), holder: address(holder) };
    }
  }
  throw new Error("no Core Card found that its winner still holds and Collector Crypt quotes");
}

const saleTable = process.env.SALE_TABLE ? address(process.env.SALE_TABLE) : undefined;
const deps: SaleSwapDeps = {
  network: "mainnet",
  swapNetwork: "mainnet",
  now,
  saleQuote: async (card, seller) => {
    const answer = await http(`${CC}/api/buyback`, {
      playerAddress: seller,
      nftAddress: card,
      sellerProgram: "kasor",
    });
    return parseSaleQuote(answer.status, answer.body, { network: "mainnet", now: now() });
  },
  quoteBuy: (input) => quoteBuy(input),
  swapInstructions: (quote, player) => swapInstructions(quote, player, undefined, false),
  tables: async (tables) => {
    if (!tables.length) return {};
    const { value } = await rpc("getMultipleAccounts", [tables, { encoding: "base64" }]);
    return Object.fromEntries(
      tables.map((t, i) => [t, parseLookupTable(Uint8Array.from(Buffer.from(value[i].data[0], "base64")))]),
    );
  },
  saleTable,
  blockhash: async () => {
    const { value } = await rpc("getLatestBlockhash", [{ commitment: "confirmed" }]);
    return { blockhash: value.blockhash, lastValidBlockHeight: BigInt(value.lastValidBlockHeight) };
  },
};

const { card, holder } = await findCard();
console.log(`Card ${card}, held by ${holder}${saleTable ? `, sale table ${saleTable}` : ", no sale table"}`);
const [usdc] = await findAssociatedTokenPda({
  owner: holder,
  tokenProgram: TOKEN_PROGRAM_ADDRESS,
  mint: address(USDC),
});
const amount = (a: { data?: [string, string] } | null | undefined) => {
  const data = Buffer.from(a?.data?.[0] ?? "", "base64");
  return data.length >= 72 ? data.readBigUInt64LE(64) : 0n;
};

let failed = false;
for (const [name, mint, expected] of TOKENS) {
  if (only && !only.some((o) => name.toLowerCase().includes(o))) continue;
  let built: Awaited<ReturnType<typeof saleSwapBytes>>;
  try {
    built = await saleSwapBytes({ card, seller: holder, mint }, deps);
  } catch (error) {
    const unfit = error instanceof SaleSwapUnfit;
    const refused = error instanceof SwapRefused;
    if (!refused || expected === "one") failed = true;
    const said = expected === "one" || !refused ? "FAIL" : unfit ? "two approvals" : "no swap offered";
    console.log(`${said}  ${name}: ${(error as Error).message}`);
    continue;
  }
  if (guards) built = { ...built, bytes: withGuards(built.bytes) };
  const program = (await rpc("getAccountInfo", [mint, { encoding: "base64" }])).value.owner as string;
  const [out] = await findAssociatedTokenPda({
    owner: holder,
    tokenProgram: address(program),
    mint: address(mint),
  });
  const before = (await rpc("getMultipleAccounts", [[usdc, out], { encoding: "base64" }])).value;
  const lamportsBefore = (await rpc("getBalance", [holder])).value as number;
  const sim = (
    await rpc("simulateTransaction", [
      Buffer.from(built.bytes).toString("base64"),
      {
        encoding: "base64",
        sigVerify: false,
        replaceRecentBlockhash: true,
        commitment: "confirmed",
        accounts: { encoding: "base64", addresses: [usdc, out, card, holder] },
      },
    ])
  ).value as { err: unknown; unitsConsumed?: number; logs?: string[]; accounts?: Json[] };
  const received =
    mint === SOL
      ? BigInt((sim.accounts?.[3]?.lamports ?? 0) - lamportsBefore)
      : amount(sim.accounts?.[1] as never) - amount(before[1]);
  const cardOwner = sim.accounts?.[2]
    ? getAddressDecoder().decode(Buffer.from(sim.accounts[2].data[0], "base64").subarray(1, 33))
    : undefined;
  const checks = {
    "no error": sim.err === null,
    "the Card left the wallet": cardOwner !== undefined && cardOwner !== holder,
    "all of the sale's USDC was swapped": amount(sim.accounts?.[0] as never) === amount(before[0]),
    // SOL's figure is net of the fee and any rent, so it is only reported
    "the token arrived, at least the quote's least": mint === SOL ? received > 0n : received >= built.minOut,
    "under a transaction's size": built.bytes.length <= 1232,
  };
  const ok = Object.values(checks).every(Boolean);
  if (!ok) failed = true;
  console.log(
    `${ok ? "one approval" : "FAIL"}  ${name}: sale ${built.sale}, ${built.bytes.length} bytes, ${sim.unitsConsumed} units, ` +
      `quoted ${built.outAmount}, least ${built.minOut}, received ${received}`,
  );
  if (!ok)
    console.log(JSON.stringify({ checks, err: sim.err, logTail: (sim.logs ?? []).slice(-6) }, null, 1));
}
console.log(failed ? "FAIL" : "PASS");
process.exit(failed ? 1 : 0);
