// Tops the devnet Pool up to a target with `fund_pool`, signed by the Pool's admin. Devnet only, throwaway key.
// Mints the missing devnet USDC for the admin first, through the faucet the Collector Crypt docs name.
//
//   ADMIN_KEY_FILE=<admin key file> TARGET_USDC=1000 pnpm exec tsx scripts/fund-pool-devnet.ts
import { findPoolTokenAddress, getFundPoolInstructionAsync } from "@card-margin/sdk";
import { loadSigner } from "@card-margin/service";
import {
  appendTransactionMessageInstructions,
  createSolanaRpc,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  type Instruction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
} from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { USDC_MINT } from "../src/lib/config";
import { faucetAirdrop } from "../src/server/drip-chain";

const keyFile = process.env.ADMIN_KEY_FILE;
if (!keyFile) throw new Error("ADMIN_KEY_FILE must name the admin's key file");
const target = BigInt(process.env.TARGET_USDC ?? "1000") * 1_000_000n;
const rpc = createSolanaRpc(process.env.RPC_URL ?? "https://api.devnet.solana.com");
const { signer: admin } = await loadSigner(keyFile);

const balanceOf = async (token: string) => {
  const { value } = await rpc.getAccountInfo(token as never, { encoding: "base64" }).send();
  if (!value) return 0n;
  const data = Buffer.from(value.data[0], "base64");
  return data.readBigUInt64LE(64);
};
const poolToken = await findPoolTokenAddress(USDC_MINT);
const [adminToken] = await findAssociatedTokenPda({ owner: admin.address, tokenProgram: TOKEN_PROGRAM_ADDRESS, mint: USDC_MINT });
const pool = await balanceOf(poolToken);
console.log(`pool holds ${Number(pool) / 1e6} USDC; target ${Number(target) / 1e6}`);
if (pool >= target) process.exit(0);
const need = target - pool;
const have = await balanceOf(adminToken);

const instructions: Instruction[] = [];
if (have < need) instructions.push(await faucetAirdrop(admin, admin.address, (need - have + 999_999n) / 1_000_000n));
instructions.push(
  await getFundPoolInstructionAsync({ admin, adminToken, poolToken, usdcMint: USDC_MINT, amount: need }),
);
const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
const signed = await signTransactionMessageWithSigners(
  pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(admin, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  ),
);
const signature = await rpc
  .sendTransaction(getBase64EncodedWireTransaction(signed), { encoding: "base64", preflightCommitment: "confirmed" })
  .send();
for (let i = 0; i < 40; i++) {
  const [status] = (await rpc.getSignatureStatuses([signature]).send()).value;
  if (status?.err) throw new Error(`fund_pool failed: ${JSON.stringify(status.err, (_, v) => (typeof v === "bigint" ? v.toString() : v))}`);
  if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") break;
  await new Promise((r) => setTimeout(r, 1000));
}
console.log(`fund_pool ${Number(need) / 1e6} USDC: ${signature}`);
console.log(`pool now holds ${Number(await balanceOf(poolToken)) / 1e6} USDC`);
