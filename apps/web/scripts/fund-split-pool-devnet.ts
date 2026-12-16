// Tops the Pack Split reimbursement pool up to TARGET_USDC on devnet, minting what the payer lacks through the faucet
// the Collector Crypt docs name. The pool backs every pot in flight, so fund it before raising the in-flight cap.
//   PAYER_KEY_FILE=<key file> TARGET_USDC=10000 pnpm exec tsx scripts/fund-split-pool-devnet.ts

import { findReimburseAuthorityPda } from "@kasor/sdk";
import { loadSigner } from "@kasor/service";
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
import { findAssociatedTokenPda, getTransferInstruction, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { USDC_MINT } from "../src/lib/config";
import { faucetAirdrop } from "../src/server/drip-chain";

const keyFile = process.env.PAYER_KEY_FILE;
if (!keyFile) throw new Error("PAYER_KEY_FILE must name the paying key file");
const target = BigInt(process.env.TARGET_USDC ?? "250") * 1_000_000n;
const rpc = createSolanaRpc(process.env.RPC_URL ?? "https://api.devnet.solana.com");
const { signer: payer } = await loadSigner(keyFile);

const ata = async (owner: typeof payer.address) =>
  (await findAssociatedTokenPda({ owner, tokenProgram: TOKEN_PROGRAM_ADDRESS, mint: USDC_MINT }))[0];
const balanceOf = async (token: string) => {
  const { value } = await rpc.getAccountInfo(token as never, { encoding: "base64" }).send();
  return value ? Buffer.from(value.data[0], "base64").readBigUInt64LE(64) : 0n;
};
const [authority] = await findReimburseAuthorityPda();
const pool = await ata(authority);
const from = await ata(payer.address);
const held = await balanceOf(pool);
console.log(`the pool holds ${Number(held) / 1e6} USDC; target ${Number(target) / 1e6}`);
if (held >= target) process.exit(0);
const need = target - held;
const have = await balanceOf(from);

const instructions: Instruction[] = [];
if (have < need)
  instructions.push(await faucetAirdrop(payer, payer.address, (need - have + 999_999n) / 1_000_000n));
instructions.push(
  getTransferInstruction({ source: from, destination: pool, authority: payer, amount: need }),
);
const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
const signed = await signTransactionMessageWithSigners(
  pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  ),
);
const signature = await rpc
  .sendTransaction(getBase64EncodedWireTransaction(signed), {
    encoding: "base64",
    preflightCommitment: "confirmed",
  })
  .send();
for (let i = 0; i < 40; i++) {
  const [status] = (await rpc.getSignatureStatuses([signature]).send()).value;
  if (status?.err)
    throw new Error(
      `the transfer failed: ${JSON.stringify(status.err, (_, v) => (typeof v === "bigint" ? v.toString() : v))}`,
    );
  if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") break;
  await new Promise((r) => setTimeout(r, 1000));
}
console.log(`sent ${Number(need) / 1e6} USDC: ${signature}`);
console.log(`the pool now holds ${Number(await balanceOf(pool)) / 1e6} USDC`);
