// The admin pays forfeited principal back into the Pool on devnet. What this script guards, and nothing more:
//  - the operator states the forfeited total they expect to be unpaid (EXPECTED_UNPAID_USDC); the script reads the
//    Config and refuses unless it matches, so a rerun after a confirmed payment is refused;
//  - the signed transaction's signature is written to a state file (written to a temporary file, flushed, then renamed)
//    BEFORE it is sent, and a second repayment is refused while the first is unresolved: not confirmed, not failed, and
//    its blockhash still valid. Status lookups search the transaction history; an unknown signature stays unresolved;
//  - an exclusive lock file stops two runs at the same time.
// It does not protect against two different state files or two machines.
//   ADMIN_KEY=admin.json AMOUNT_USDC=30 EXPECTED_UNPAID_USDC=100 [STATE_FILE=.repay-forfeited.json] \
//   pnpm --filter @card-margin/sdk devnet-repay-forfeited
import {
  closeSync,
  existsSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import {
  fetchEncodedAccount,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  type Signature,
} from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import {
  buildSignedTransaction,
  decodeConfig,
  findConfigPda,
  findPoolTokenAddress,
  getRepayForfeitedInstructionAsync,
} from "../src";
import { blockhash, rpc, signerFrom, USDC_MINT } from "./devnet";
import {
  type AttemptStatus,
  mayBuildAnother,
  parseUsdc,
  type RepayAttempt,
  totalMatches,
} from "./repayGuard";

const admin = await signerFrom(process.env.ADMIN_KEY);
const stateFile = process.env.STATE_FILE ?? ".repay-forfeited.json";
const lockFile = `${stateFile}.lock`;
const amount = parseUsdc(process.env.AMOUNT_USDC, "AMOUNT_USDC");
const expectedUnpaid = parseUsdc(process.env.EXPECTED_UNPAID_USDC, "EXPECTED_UNPAID_USDC");

let lock: number;
try {
  lock = openSync(lockFile, "wx");
} catch {
  throw new Error(`${lockFile} exists: another run is going, or one died. Check before removing it.`);
}
try {
  const [configAddress] = await findConfigPda();
  const encoded = await fetchEncodedAccount(rpc, configAddress);
  if (!encoded.exists) throw new Error("the Config account does not exist");
  const config = decodeConfig(encoded).data;
  const match = totalMatches(expectedUnpaid, config.forfeitedUnpaid);
  if (!match.ok) throw new Error(match.reason);
  if (amount > config.forfeitedUnpaid)
    throw new Error("AMOUNT_USDC is above the forfeited total still unpaid");

  let previous: RepayAttempt | undefined;
  if (existsSync(stateFile)) {
    try {
      previous = JSON.parse(readFileSync(stateFile, "utf8")) as RepayAttempt;
    } catch {
      throw new Error(`${stateFile} cannot be read: do not guess, check the last signature by hand`);
    }
  }
  let status: AttemptStatus = "unknown";
  if (previous) {
    const [found] = (
      await rpc
        .getSignatureStatuses([previous.signature as Signature], { searchTransactionHistory: true })
        .send()
    ).value;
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

  // Written to a temporary file, flushed, then renamed: whatever happens next, the signature is on disk and the file is
  // never half written.
  const attempt: RepayAttempt = {
    signature,
    amount: amount.toString(),
    lastValidBlockHeight: latest.lastValidBlockHeight.toString(),
  };
  const temporary = `${stateFile}.tmp`;
  const fd = openSync(temporary, "w");
  writeSync(fd, JSON.stringify(attempt, null, 2));
  fsyncSync(fd);
  closeSync(fd);
  renameSync(temporary, stateFile);
  console.log(`Repaying ${amount} base units; signature ${signature} written to ${stateFile} before sending`);

  await rpc
    .sendTransaction(getBase64EncodedWireTransaction(signed), {
      encoding: "base64",
      preflightCommitment: "confirmed",
    })
    .send();
  console.log(
    "Sent. Read the Config's forfeited total or the signature's status to see whether it confirmed.",
  );
} finally {
  closeSync(lock);
  unlinkSync(lockFile);
}
