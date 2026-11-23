// The admin pays forfeited principal back into the Pool on devnet. The signed transaction's signature is written to a
// state file BEFORE it is sent, and a second repayment is refused while the first is unresolved, so a lost response can
// never turn one repayment into two payments.
//   ADMIN_KEY=admin.json AMOUNT_USDC=30 [STATE_FILE=.repay-forfeited.json] pnpm --filter @card-margin/sdk devnet-repay-forfeited
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, writeSync } from "node:fs";
import { getBase64EncodedWireTransaction, getSignatureFromTransaction, type Signature } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { buildSignedTransaction, findPoolTokenAddress, getRepayForfeitedInstructionAsync } from "../src";
import { blockhash, rpc, signerFrom, USDC_MINT } from "./devnet";
import { type AttemptStatus, mayBuildAnother, type RepayAttempt } from "./repayGuard";

const admin = await signerFrom(process.env.ADMIN_KEY);
const stateFile = process.env.STATE_FILE ?? ".repay-forfeited.json";
const amountText = process.env.AMOUNT_USDC;
if (!amountText || !/^\d+(\.\d{1,6})?$/.test(amountText))
  throw new Error("AMOUNT_USDC is required, up to 6 decimals");
const amount = BigInt(Math.round(Number(amountText) * 1_000_000));

const previous: RepayAttempt | undefined = existsSync(stateFile)
  ? (JSON.parse(readFileSync(stateFile, "utf8")) as RepayAttempt)
  : undefined;
let status: AttemptStatus = "unknown";
if (previous) {
  const [found] = (await rpc.getSignatureStatuses([previous.signature as Signature]).send()).value;
  if (found?.err) status = "failed";
  else if (found?.confirmationStatus === "confirmed" || found?.confirmationStatus === "finalized")
    status = "confirmed";
}
const height = await rpc.getBlockHeight({ commitment: "confirmed" }).send();
const decision = mayBuildAnother(previous, status, height);
if (!decision.ok) throw new Error(decision.reason);
if (previous)
  console.log(`The previous repayment ${previous.signature} is resolved (${status}); building a new one.`);

const [adminToken] = await findAssociatedTokenPda({
  owner: admin.address,
  tokenProgram: TOKEN_PROGRAM_ADDRESS,
  mint: USDC_MINT,
});
const instruction = await getRepayForfeitedInstructionAsync({
  admin,
  adminToken,
  poolToken: await findPoolTokenAddress(USDC_MINT),
  usdcMint: USDC_MINT,
  amount,
});
const latest = await blockhash();
const signed = await buildSignedTransaction({
  feePayer: admin,
  instructions: [instruction],
  blockhash: latest,
});
const signature = getSignatureFromTransaction(signed);

// Written and flushed before the send: whatever happens next, the signature is on disk.
const attempt: RepayAttempt = {
  signature,
  amount: amount.toString(),
  lastValidBlockHeight: latest.lastValidBlockHeight.toString(),
};
const fd = openSync(stateFile, "w");
writeSync(fd, JSON.stringify(attempt, null, 2));
fsyncSync(fd);
closeSync(fd);
console.log(`Repaying ${amountText} USDC; signature ${signature} written to ${stateFile} before sending`);

await rpc
  .sendTransaction(getBase64EncodedWireTransaction(signed), {
    encoding: "base64",
    preflightCommitment: "confirmed",
  })
  .send();
console.log("Sent. Run the script again, or read the Config's forfeited total, to see whether it confirmed.");
