// Mainnet, read-only: the swap a token checkout issues after a sale (Sell for the token), built as the server builds it
// (`jupiterSwaps.issue` in src/server/checkout/runtime.ts: `quoteBuy`, then `swapTransaction`) and simulated without a
// signature. Nothing is signed or sent. PASS when the wallet spends exactly the sale's USDC and receives at least the
// quote's least of the token.
//   SIM_WALLET=<a mainnet wallet holding at least SALE USDC and some SOL> MINT=<the token>
//   [SALE=<USDC base units, default 12230000>] [MAINNET_RPC_URL=<rpc>] pnpm exec tsx scripts/check-sale-swap.ts
import { address } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { toBase64 } from "../src/lib/chain";
import { NETWORKS } from "../src/lib/config";
import { quoteBuy, swapTransaction } from "../src/lib/tokenSwap";

const RPC = process.env.MAINNET_RPC_URL ?? "https://api.mainnet-beta.solana.com";
const wallet = process.env.SIM_WALLET;
const mint = process.env.MINT;
if (!wallet || !mint) throw new Error("SIM_WALLET=<mainnet wallet with USDC> and MINT=<token> are required");
const owner = address(wallet);
const sale = BigInt(process.env.SALE ?? "12230000");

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

type Parsed = { data: { parsed: { info: { tokenAmount: { amount: string } } } } } | null;
const amountOf = (account: Parsed | undefined) => BigInt(account?.data.parsed.info.tokenAmount.amount ?? "0");

const mintAccount = (await rpcCall("getAccountInfo", [mint, { encoding: "base64" }])) as {
  value: { owner: string } | null;
};
if (!mintAccount.value) throw new Error(`${mint} is not a mint on mainnet`);
const ata = async (m: string, tokenProgram: string) =>
  (await findAssociatedTokenPda({ owner, mint: address(m), tokenProgram: address(tokenProgram) }))[0];
const usdcAccount = await ata(NETWORKS.mainnet.usdcMint, TOKEN_PROGRAM_ADDRESS);
const tokenAccount = await ata(mint, mintAccount.value.owner);

const before = (await rpcCall("getMultipleAccounts", [
  [usdcAccount, tokenAccount],
  { encoding: "jsonParsed" },
])) as { value: Parsed[] };
const usdcBefore = amountOf(before.value[0]);
if (usdcBefore < sale)
  throw new Error(`SIM_WALLET holds ${usdcBefore} USDC units, less than the sale's ${sale}`);

const quote = await quoteBuy({ outputMint: mint, usdc: sale });
console.log(
  `quote: ${sale} USDC units into about ${quote.outAmount}, at least ${quote.receiveMin} of ${mint}, impact ${(quote.impact * 100).toFixed(3)}%`,
);
const built = await swapTransaction(quote, owner);
console.log(`transaction: ${built.transaction.length} bytes, the wallet alone signs it and pays its fee`);

const { value } = (await rpcCall("simulateTransaction", [
  toBase64(built.transaction),
  {
    encoding: "base64",
    sigVerify: false,
    replaceRecentBlockhash: true,
    accounts: { encoding: "jsonParsed", addresses: [usdcAccount, tokenAccount] },
  },
])) as { value: { err: unknown; unitsConsumed?: number; accounts?: Parsed[] } };
if (value.err) {
  console.log(`FAIL: the swap failed in simulation: ${JSON.stringify(value.err)}`);
  process.exit(1);
}
const spent = usdcBefore - amountOf(value.accounts?.[0]);
const received = amountOf(value.accounts?.[1]) - amountOf(before.value[1]);
console.log(`simulated: ${value.unitsConsumed} units, USDC spent ${spent}, token received ${received}`);
let failed = false;
if (spent !== sale) {
  console.log(`FAIL: the swap spent ${spent} USDC units, not exactly the sale's ${sale}`);
  failed = true;
}
if (received < quote.receiveMin) {
  console.log(`FAIL: received ${received}, less than the quote's least ${quote.receiveMin}`);
  failed = true;
}
if (failed) process.exit(1);
console.log("PASS");
