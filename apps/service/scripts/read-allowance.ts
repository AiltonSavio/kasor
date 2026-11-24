// Reads Collector Crypt's treasury allowance the way the Attestor does, read only: no transaction is sent.
//   RPC_URL=https://api.mainnet-beta.solana.com TREASURY=<token account> POLICY=<cc_buyback policy> pnpm read-allowance
import { address, createSolanaRpc } from "@solana/kit";
import { readTokenAllowance } from "../src/allowance";

const rpc = createSolanaRpc(process.env.RPC_URL ?? "https://api.devnet.solana.com");
const treasury = address(process.env.TREASURY ?? "");
const policy = address(process.env.POLICY ?? "6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq");
const read = await rpc.getAccountInfo(treasury, { encoding: "base64", commitment: "confirmed" }).send();
if (!read.value) throw new Error("the treasury account does not exist");
const allowance = readTokenAllowance(new Uint8Array(Buffer.from(read.value.data[0], "base64")));
if (!allowance) throw new Error("not a token account");
const usdc = (n: bigint) => `${n / 1_000_000n}.${(n % 1_000_000n).toString().padStart(6, "0")}`;
console.log(
  JSON.stringify({
    slot: Number(read.context.slot),
    treasury,
    delegate: allowance.delegate,
    delegateIsPolicy: allowance.delegate === policy,
    delegatedAmount: allowance.delegatedAmount.toString(),
    delegatedUsdc: usdc(allowance.delegatedAmount),
  }),
);
