import { generateKeyPairSigner, getAddressEncoder, lamports } from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  decodeLoan,
  findCardMarginPda,
  findConfigPda,
  findPoolTokenAddress,
  findProgramDataAddress,
  getDepositCardInstructionAsync,
  getInitializeInstructionAsync,
  getReclaimInstructionAsync,
  getReclaimUndrawnInstruction,
  LoanState,
} from "../src";
import { addCard, CC_PROGRAM, fixtureAccount, newSvm, POLICY, send, USDC, USDC_MINT } from "./litesvm";

const LIMITS = {
  maxDrawBps: 7_500,
  feeBps: 100,
  minDraw: 10n * USDC,
  maxLoan: 200n * USDC,
  maxOutstanding: 1_000n * USDC,
  windowBufferSecs: 4n * 3_600n,
  minTimeLeftSecs: 2n * 3_600n,
  maxWindowSecs: 72n * 3_600n,
  longestLoanSecs: null,
};

/**
 * A Card deposited under the new program, with the Loan set back to version 1 and the Config replaced by the real
 * devnet account (257 bytes, version 1, read-only dump), as devnet stands before the migration.
 */
async function depositedLoanOnAnUnmigratedConfig() {
  const admin = await generateKeyPairSigner();
  const player = await generateKeyPairSigner();
  const attestor = await generateKeyPairSigner();
  const svm = await newSvm(admin.address);
  svm.airdrop(admin.address, lamports(10_000_000_000n));
  svm.airdrop(player.address, lamports(1_000_000_000n));
  const { card, collection } = addCard(svm, player.address);
  const initialize = await getInitializeInstructionAsync({
    admin,
    programData: await findProgramDataAddress(),
    usdcMint: USDC_MINT,
    poolToken: await findPoolTokenAddress(USDC_MINT),
    ccProgram: CC_PROGRAM,
    ccPolicy: POLICY,
    attestor: attestor.address,
    limits: LIMITS,
  });
  await send(svm, admin, [initialize]);
  await send(svm, player, [await getDepositCardInstructionAsync({ player, card, collection })]);

  const [loanAddress] = await findCardMarginPda("loan", card);
  const loanAccount = svm.getAccount(loanAddress);
  if (!loanAccount.exists) throw new Error("no Loan");
  const loanData = new Uint8Array(loanAccount.data);
  loanData[8] = 1;
  svm.setAccount({ ...loanAccount, data: loanData });
  const decodedLoan = decodeLoan(svm.getAccount(loanAddress) as never).data;
  expect(decodedLoan.version).toBe(1);
  expect(decodedLoan.state).toBe(LoanState.Deposited);

  const [configAddress] = await findConfigPda();
  const dump = fixtureAccount("devnet_config_v1");
  expect(dump.data.length).toBe(257);
  expect(dump.data[8]).toBe(1);
  svm.setAccount({ ...dump, address: configAddress });
  return { svm, player, card, collection };
}

describe("a Deposited Loan's Reclaim on a Config nobody has migrated", () => {
  it("works with the instruction built for a Loan that was never drawn", async () => {
    const { svm, player, card, collection } = await depositedLoanOnAnUnmigratedConfig();
    const reclaim = await getReclaimUndrawnInstruction({
      player,
      card,
      collection,
      expectedLoanNumber: 1n,
    });
    await send(svm, player, [reclaim]);
    const [loan] = await findCardMarginPda("loan", card);
    expect(svm.getAccount(loan).exists).toBe(false);
    const cardAccount = svm.getAccount(card);
    if (!cardAccount.exists) throw new Error("no Card");
    expect(Array.from(cardAccount.data.slice(1, 33))).toEqual(
      Array.from(getAddressEncoder().encode(player.address)),
    );
  });

  it("fails with the Config in the instruction, which is what the old builder sent", async () => {
    const { svm, player, card, collection } = await depositedLoanOnAnUnmigratedConfig();
    const withConfig = await getReclaimInstructionAsync({
      player,
      card,
      collection,
      expectedLoanNumber: 1n,
    });
    await expect(send(svm, player, [withConfig])).rejects.toThrow(/AccountDidNotDeserialize|3003/);
  });
});
