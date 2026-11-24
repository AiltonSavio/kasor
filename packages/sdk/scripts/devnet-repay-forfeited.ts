// The admin pays forfeited principal back into the Pool on devnet. The instruction itself names the forfeited total the
// admin expects (EXPECTED_UNPAID_USDC) and the program refuses unless the Config holds exactly that when it runs, so a
// second payment built from the same command fails on chain once the first has landed. This script only reads the
// Config, prints what it is about to do, and sends.
//   ADMIN_KEY=admin.json AMOUNT_USDC=30 EXPECTED_UNPAID_USDC=100 pnpm --filter @card-margin/sdk devnet-repay-forfeited
import {
  fetchEncodedAccount,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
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

/** USDC text such as "30" or "30.25" (up to 6 decimals) straight to base units, with no floating point. */
function usdc(text: string | undefined, name: string): bigint {
  if (!text || !/^\d+(\.\d{1,6})?$/.test(text))
    throw new Error(`${name} is required: USDC with up to 6 decimals`);
  const [whole, fraction = ""] = text.split(".");
  return BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, "0"));
}

const admin = await signerFrom(process.env.ADMIN_KEY);
const amount = usdc(process.env.AMOUNT_USDC, "AMOUNT_USDC");
const expectedUnpaid = usdc(process.env.EXPECTED_UNPAID_USDC, "EXPECTED_UNPAID_USDC");

const [configAddress] = await findConfigPda();
const encoded = await fetchEncodedAccount(rpc, configAddress);
if (!encoded.exists) throw new Error("the Config account does not exist");
const unpaidNow = decodeConfig(encoded).data.forfeitedUnpaid;
console.log(
  `Repaying ${amount} base units against an expected unpaid total of ${expectedUnpaid}; the Config holds ${unpaidNow} now`,
);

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
  expectedUnpaid,
});
const signed = await buildSignedTransaction({
  feePayer: admin,
  instructions: [instruction],
  blockhash: await blockhash(),
});
const signature = getSignatureFromTransaction(signed);
console.log(`Sending ${signature}`);
await rpc
  .sendTransaction(getBase64EncodedWireTransaction(signed), {
    encoding: "base64",
    preflightCommitment: "confirmed",
  })
  .send();
console.log("Sent. Read the Config's forfeited total or the signature's status to see whether it confirmed.");
