import { generateKeyPairSigner, getAddressEncoder, lamports } from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  findCardMarginPda,
  findConfigPda,
  findPoolTokenAddress,
  findProgramDataAddress,
  getDepositCardInstructionAsync,
  getInitializeInstructionAsync,
  getReclaimInstructionAsync,
  getReclaimUndrawnInstruction,
} from "../src";
import { addCard, CC_PROGRAM, newSvm, POLICY, send, USDC, USDC_MINT } from "./litesvm";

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

/** A Card deposited under the new program, with the Config cut back to the 257-byte version 1 layout devnet still has. */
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

  const [configAddress] = await findConfigPda();
  const config = svm.getAccount(configAddress);
  if (!config.exists) throw new Error("no Config");
  const old = new Uint8Array(config.data.slice(0, 257));
  old[8] = 1;
  svm.setAccount({ ...config, data: old, space: 257n });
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
    await expect(send(svm, player, [withConfig])).rejects.toThrow();
  });
});
