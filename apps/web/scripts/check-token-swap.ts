//   SIM_WALLET=<a mainnet wallet holding the token> [INPUT_MINT=<mint, default SOL>] [SHORT=<USDC base units, default 12200000>]
//   [ESTIMATE=<token base units the gap takes, for the exact-in fallback>] pnpm exec tsx scripts/check-token-swap.ts
import { address, getCompiledTransactionMessageDecoder, getTransactionDecoder } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { toBase64 } from "../src/lib/chain";
import { NETWORKS } from "../src/lib/config";
import { quoteSwap, swapTransaction } from "../src/lib/tokenSwap";
import { WSOL_MINT } from "../src/lib/tokenVerdict";

const RPC = process.env.MAINNET_RPC_URL ?? "https://api.mainnet-beta.solana.com";
const wallet = process.env.SIM_WALLET;
if (!wallet) throw new Error("SIM_WALLET=<a mainnet wallet holding the token> is required");
const owner = address(wallet);
const inputMint = process.env.INPUT_MINT ?? WSOL_MINT;
const short = BigInt(process.env.SHORT ?? "12200000");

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

const spendable =
  inputMint === WSOL_MINT
    ? BigInt(((await rpcCall("getBalance", [owner])) as { value: number }).value) - 20_000_000n
    : BigInt(process.env.SPENDABLE ?? "0");
const quote = await quoteSwap({ inputMint, spendable, short, estimate: BigInt(process.env.ESTIMATE ?? "0") });
console.log(
  `quote: ${quote.mode}, spends at most ${quote.spendMax}, pays at least ${quote.receiveMin} USDC units, impact ${(quote.impact * 100).toFixed(3)}%`,
);
const built = await swapTransaction(quote, owner);
console.log(`transaction: ${built.transaction.length} bytes, the wallet alone signs it and pays its fee`);
const message = getCompiledTransactionMessageDecoder().decode(
  getTransactionDecoder().decode(built.transaction).messageBytes,
);
console.log(
  `fee payer: ${message.staticAccounts[0]}, signatures required: ${message.header.numSignerAccounts}`,
);
if (message.header.numSignerAccounts !== 1 || message.staticAccounts[0] !== owner) {
  console.log("FAIL: the wallet is not the transaction's only signer");
  process.exit(1);
}
if (message.version !== "legacy" && message.version !== 0)
  throw new Error(`unexpected message version ${message.version}`);
for (const [i, ix] of message.instructions.entries())
  console.log(`instruction ${i + 1}: ${message.staticAccounts[ix.programAddressIndex]}`);

const [usdc] = await findAssociatedTokenPda({
  owner,
  mint: address(NETWORKS.mainnet.usdcMint),
  tokenProgram: TOKEN_PROGRAM_ADDRESS,
});
const before = (await rpcCall("getTokenAccountBalance", [usdc]).catch(() => null)) as {
  value?: { amount: string };
} | null;
const { value } = (await rpcCall("simulateTransaction", [
  toBase64(built.transaction),
  {
    encoding: "base64",
    sigVerify: false,
    replaceRecentBlockhash: true,
    accounts: { encoding: "jsonParsed", addresses: [usdc] },
  },
])) as {
  value: {
    err: unknown;
    unitsConsumed?: number;
    accounts?: ({ data: { parsed: { info: { tokenAmount: { amount: string } } } } } | null)[];
  };
};
if (value.err) {
  console.log(`FAIL: the swap failed in simulation: ${JSON.stringify(value.err)}`);
  process.exit(1);
}
const after = BigInt(value.accounts?.[0]?.data.parsed.info.tokenAmount.amount ?? "0");
const rose = after - BigInt(before?.value?.amount ?? "0");
console.log(`simulated: ${value.unitsConsumed} units, USDC rose by ${rose}`);
if (rose < quote.receiveMin) {
  console.log(`FAIL: USDC rose by ${rose}, less than the quote's least ${quote.receiveMin}`);
  process.exit(1);
}
console.log("PASS");
