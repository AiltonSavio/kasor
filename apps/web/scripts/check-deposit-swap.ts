// Checks the checkout's swap of a sale into an app's deposit token on live mainnet, without signing or sending: it asks
// Jupiter for the quote the window uses (`quoteBuy`), builds the transaction (`swapTransaction`) and simulates it for a
// wallet that holds USDC, then checks the wallet would receive at least the quote's least amount of the token.
//   SIM_WALLET=<a mainnet wallet holding USDC> [OUTPUT_MINT=<mint, default SOL>] [USDC=<base units, default 24650000>]
//   [MAINNET_RPC_URL=<url>] pnpm exec tsx scripts/check-deposit-swap.ts
import { address } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { toBase64 } from "../src/lib/chain";
import { quoteBuy, swapTransaction } from "../src/lib/tokenSwap";
import { WSOL_MINT } from "../src/lib/tokenVerdict";

const RPC = process.env.MAINNET_RPC_URL ?? "https://api.mainnet-beta.solana.com";
const wallet = process.env.SIM_WALLET;
if (!wallet) throw new Error("SIM_WALLET=<a mainnet wallet holding USDC> is required");
const owner = address(wallet);
const outputMint = process.env.OUTPUT_MINT ?? WSOL_MINT;
const usdc = BigInt(process.env.USDC ?? "24650000");

async function rpcCall(method: string, params: unknown[]): Promise<unknown> {
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await res.json()) as { result?: unknown; error?: unknown };
  if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error)}`);
  return body.result;
}

const quote = await quoteBuy({ outputMint, usdc });
console.log(
  `quote: spends ${quote.spendMax} USDC units, receives at least ${quote.receiveMin} of ${outputMint}, impact ${(quote.impact * 100).toFixed(3)}%`,
);
const built = await swapTransaction(quote, owner);
console.log(`transaction: ${built.transaction.length} bytes, the wallet alone signs it and pays its fee`);

const sol = outputMint === WSOL_MINT;
const [held] = sol
  ? [owner]
  : await findAssociatedTokenPda({ owner, mint: address(outputMint), tokenProgram: TOKEN_PROGRAM_ADDRESS });
type Parsed = { lamports: number; data: { parsed?: { info: { tokenAmount: { amount: string } } } } } | null;
const amountOf = (account: Parsed) =>
  sol ? BigInt(account?.lamports ?? 0) : BigInt(account?.data.parsed?.info.tokenAmount.amount ?? "0");
const before = (await rpcCall("getAccountInfo", [held, { encoding: "jsonParsed" }])) as { value: Parsed };
const { value } = (await rpcCall("simulateTransaction", [
  toBase64(built.transaction),
  {
    encoding: "base64",
    sigVerify: false,
    replaceRecentBlockhash: true,
    accounts: { encoding: "jsonParsed", addresses: [held] },
  },
])) as { value: { err: unknown; unitsConsumed?: number; accounts?: Parsed[] } };
if (value.err) {
  console.log(`FAIL: the swap failed in simulation: ${JSON.stringify(value.err)}`);
  process.exit(1);
}
// For SOL the wallet's lamports also pay the fee and any rent of a wrapped account it closes; the fee is small next to
// the least amount, so the rise is checked against the least amount less 0.01 SOL.
const slack = sol ? 10_000_000n : 0n;
const rose = amountOf(value.accounts?.[0] ?? null) - amountOf(before.value);
console.log(`simulated: ${value.unitsConsumed} units, the wallet's ${sol ? "SOL" : "token"} rose by ${rose}`);
if (rose + slack < BigInt(quote.receiveMin)) {
  console.log(`FAIL: it rose by ${rose}, less than the quote's least ${quote.receiveMin}`);
  process.exit(1);
}
console.log("PASS");
