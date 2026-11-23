import { createHash } from "node:crypto";
import {
  type Address,
  address,
  generateKeyPair,
  generateKeyPairSigner,
  getAddressEncoder,
  getAddressFromPublicKey,
  getBase64Decoder,
  getProgramDerivedAddress,
  lamports,
  signBytes,
} from "@solana/kit";
import { describe, expect, it } from "vitest";
import {
  buildSignedTransaction,
  type CollectorCryptSettleQuote,
  decodeConfig,
  decodeLoan,
  findCardMarginPda,
  findClaimTokenAddress,
  findConfigPda,
  findPoolTokenAddress,
  findProgramDataAddress,
  forfeitStart,
  getClaimToWalletInstruction,
  getCreateLookupTableInstructions,
  getDepositCardInstructionAsync,
  getDrawInstructions,
  getForfeitLoanInstruction,
  getFundPoolInstructionAsync,
  getInitializeInstructionAsync,
  getLookupTableAddresses,
  getSetTreasuryInstructionAsync,
  getSettleInstructions,
  LoanState,
  TERMS_VERSION,
  transactionSize,
} from "../src";
import {
  addCard,
  CC_PROGRAM,
  fixtureAccount,
  newSvm,
  POLICY,
  send,
  setTokenAccount,
  tokenBalance,
  USDC,
  USDC_MINT,
  usdcAccountOf,
} from "./litesvm";

const encode = (a: Address) => new Uint8Array(getAddressEncoder().encode(a));
const u64 = (n: bigint) => new Uint8Array(new BigUint64Array([n]).buffer);

/** A Quote in the shape of Collector Crypt's response, signed with a test key standing in for its signer. */
async function testQuote(
  signer: CryptoKeyPair,
  seller: Address,
  asset: Address,
  price: bigint,
  expiresAt: bigint,
  quoteId = 4242n,
): Promise<CollectorCryptSettleQuote> {
  const destinationOwner = address("Lowovruwau5pKnA7yhGj3JiE5moXTsn7mGG6dU53S2z");
  const memo = `sdk-test-${quoteId}:buyback`;
  const digest = createHash("sha256")
    .update("cc-buyback-quote-v2")
    .update(encode(CC_PROGRAM))
    .update(encode(seller))
    .update(encode(asset))
    .update(encode(destinationOwner))
    .update(encode(USDC_MINT))
    .update(u64(price))
    .update(u64(expiresAt))
    .update(u64(quoteId))
    .update(memo)
    .digest();
  const signature = await signBytes(signer.privateKey, digest);
  const [quoteMarker] = await getProgramDerivedAddress({
    programAddress: CC_PROGRAM,
    seeds: ["quote", digest],
  });
  const data = new Uint8Array(144);
  data.set([1, 0], 0);
  new DataView(data.buffer).setUint16(2, 48, true);
  new DataView(data.buffer).setUint16(4, 0xffff, true);
  new DataView(data.buffer).setUint16(6, 16, true);
  new DataView(data.buffer).setUint16(8, 0xffff, true);
  new DataView(data.buffer).setUint16(10, 112, true);
  new DataView(data.buffer).setUint16(12, 32, true);
  new DataView(data.buffer).setUint16(14, 0xffff, true);
  data.set(encode(await getAddressFromPublicKey(signer.publicKey)), 16);
  data.set(signature, 48);
  data.set(digest, 112);
  return {
    price: price.toString(),
    expiresAt: Number(expiresAt),
    quoteId: quoteId.toString(),
    destinationOwner,
    memo,
    treasury: fixtureAccount("lane_treasury").address,
    rentVault: fixtureAccount("rent_vault").address,
    quoteMarker,
    ed25519Instruction: {
      programId: "Ed25519SigVerify111111111111111111111111111",
      data: getBase64Decoder().decode(data),
    },
  };
}

describe("Draw, Settle and Claim transactions", () => {
  it.each(["the Player", "a stranger", "a stranger who forfeits after the grace period"] as const)(
    "draws, then %s settles, on a lookup table",
    async (settler) => {
      const quoteKeys = await generateKeyPair();
      const admin = await generateKeyPairSigner();
      const attestor = await generateKeyPairSigner();
      const player = await generateKeyPairSigner();
      const svm = await newSvm(admin.address, await getAddressFromPublicKey(quoteKeys.publicKey));
      for (const who of [admin, player]) svm.airdrop(who.address, lamports(10_000_000_000n));
      const adminToken = await usdcAccountOf(admin.address);
      setTokenAccount(svm, adminToken, admin.address, 500n * USDC);
      const playerToken = await usdcAccountOf(player.address);
      setTokenAccount(svm, playerToken, player.address, 0n);
      const poolToken = await findPoolTokenAddress(USDC_MINT);
      const { card, collection } = addCard(svm, player.address);

      const initialize = await getInitializeInstructionAsync({
        admin,
        programData: await findProgramDataAddress(),
        usdcMint: USDC_MINT,
        poolToken,
        ccProgram: CC_PROGRAM,
        ccPolicy: POLICY,
        attestor: attestor.address,
        limits: {
          maxDrawBps: 7_500,
          feeBps: 100,
          minDraw: 10n * USDC,
          maxLoan: 200n * USDC,
          maxOutstanding: 1_000n * USDC,
          windowBufferSecs: 4n * 3_600n,
          minTimeLeftSecs: 2n * 3_600n,
          maxWindowSecs: 72n * 3_600n,
          longestLoanSecs: null,
        },
      });
      const treasury = await generateKeyPairSigner();
      svm.airdrop(treasury.address, lamports(1_000_000_000n));
      const setTreasury = await getSetTreasuryInstructionAsync({ admin, treasury });
      await send(svm, admin, [initialize, setTreasury]);
      const fund = await getFundPoolInstructionAsync({
        admin,
        adminToken,
        poolToken,
        usdcMint: USDC_MINT,
        amount: 300n * USDC,
      });
      await send(svm, admin, [fund]);
      await send(svm, player, [await getDepositCardInstructionAsync({ player, card, collection })]);

      const [custody] = await findCardMarginPda("custody", card);
      const now = svm.getClock().unixTimestamp;
      const quote = await testQuote(quoteKeys, custody, card, 50n * USDC, now + 600n);
      const draw = await getDrawInstructions({
        player,
        attestor,
        card,
        collection,
        ccPolicy: POLICY,
        usdcMint: USDC_MINT,
        poolToken,
        playerToken,
        expectedLoanNumber: 1n,
        termsVersion: TERMS_VERSION,
        maxFee: 300_000n,
        minDeadline: now + 68n * 3_600n,
        principal: 30n * USDC,
        quote,
        windowEnd: now + 72n * 3_600n,
      });

      const sizeFor = async (lookupTables?: Record<Address, Address[]>) =>
        transactionSize(
          await buildSignedTransaction({
            feePayer: player,
            instructions: draw,
            blockhash: { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 0n },
            lookupTables,
          }),
        );
      const without = await sizeFor();

      const addresses = await getLookupTableAddresses({
        usdcMint: USDC_MINT,
        ccPolicy: POLICY,
        laneTreasury: fixtureAccount("lane_treasury").address,
        rentVault: fixtureAccount("rent_vault").address,
        collection,
      });
      const recentSlot = svm.getSlotHashes()[0].slot;
      const created = await getCreateLookupTableInstructions({
        authority: admin,
        payer: admin,
        recentSlot,
        addresses,
      });
      await send(svm, admin, created.instructions);
      svm.warpToSlot(recentSlot + 1n);
      const lookupTables = { [created.lookupTable]: addresses };
      const withTable = await sizeFor(lookupTables);
      console.log(`Draw transaction: ${without} bytes without a lookup table, ${withTable} with one`);
      expect(withTable).toBeLessThan(without);
      expect(withTable).toBeLessThanOrEqual(1_232);

      const { result } = await send(svm, player, draw, lookupTables);
      console.log(`Draw compute units: ${result.computeUnitsConsumed()}`);
      expect(tokenBalance(svm, playerToken)).toBe(30n * USDC);
      const [loanAddress] = await findCardMarginPda("loan", card);
      const loan = svm.getAccount(loanAddress);
      if (!loan.exists) throw new Error("no Loan");
      const decoded = decodeLoan(loan).data;
      expect(decoded.state).toBe(LoanState.Drawn);
      expect(decoded.principal).toBe(30n * USDC);
      expect(decoded.floor).toBe(50n * USDC);
      expect(decoded.fee).toBe(300_000n);

      if (settler === "a stranger who forfeits after the grace period") {
        const caller = await generateKeyPairSigner();
        svm.airdrop(caller.address, lamports(1_000_000_000n));
        const clock = svm.getClock();
        clock.unixTimestamp = forfeitStart(decoded.windowEnd, decoded.drawnAt);
        svm.setClock(clock);
        const forfeit = [
          await getForfeitLoanInstruction({
            caller,
            player: player.address,
            card,
            collection,
            treasury: treasury.address,
            usdcMint: USDC_MINT,
            expectedLoanNumber: 1n,
          }),
        ];
        const forfeited = await send(svm, caller, forfeit, lookupTables);
        console.log(`Forfeit: ${forfeited.result.computeUnitsConsumed()} compute units`);
        expect(svm.getAccount(loanAddress).exists).toBe(false);
        expect(tokenBalance(svm, poolToken)).toBe(300n * USDC - 30n * USDC + 0n);
        const [config] = await findConfigPda();
        const decodedConfig = decodeConfig(svm.getAccount(config) as never).data;
        expect(decodedConfig.outstandingPrincipal).toBe(0n);
        expect(decodedConfig.forfeitedUnpaid).toBe(30n * USDC);
        return;
      }
      const byPlayer = settler === "the Player";
      const caller = byPlayer ? player : await generateKeyPairSigner();
      let settleTime = now;
      if (!byPlayer) {
        svm.airdrop(caller.address, lamports(1_000_000_000n));
        settleTime = decoded.deadline;
        const clock = svm.getClock();
        clock.unixTimestamp = settleTime;
        svm.setClock(clock);
      }
      const settleQuote = await testQuote(quoteKeys, custody, card, 50n * USDC, settleTime + 600n, 4243n);
      const settle = await getSettleInstructions({
        caller,
        player: player.address,
        playerDestination: playerToken,
        expectedLoanNumber: 1n,
        card,
        collection,
        ccPolicy: POLICY,
        usdcMint: USDC_MINT,
        quote: settleQuote,
      });
      const settleSize = async (lookupTables?: Record<Address, Address[]>) =>
        transactionSize(
          await buildSignedTransaction({
            feePayer: caller,
            instructions: settle,
            blockhash: { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 0n },
            lookupTables,
          }),
        );
      const settleWithout = await settleSize();
      const settleWith = await settleSize(lookupTables);
      console.log(
        `Settle by ${settler}: ${settleWithout} bytes without a lookup table, ${settleWith} with one`,
      );
      expect(settleWith).toBeLessThanOrEqual(1_232);
      const settled = await send(svm, caller, settle, lookupTables);
      console.log(`Settle by ${settler}: ${settled.result.computeUnitsConsumed()} compute units`);
      expect(tokenBalance(svm, poolToken)).toBe(300n * USDC + 300_000n);
      expect(svm.getAccount(loanAddress).exists).toBe(false);
      const surplus = 50n * USDC - 30_300_000n;
      const claimToken = await findClaimTokenAddress(player.address, USDC_MINT);
      if (byPlayer) {
        expect(tokenBalance(svm, playerToken)).toBe(30n * USDC + surplus);
        expect(tokenBalance(svm, claimToken)).toBe(0n);
        return;
      }
      expect(tokenBalance(svm, playerToken)).toBe(30n * USDC);
      expect(tokenBalance(svm, claimToken)).toBe(surplus);

      const claim = await getClaimToWalletInstruction({
        player,
        destination: playerToken,
        usdcMint: USDC_MINT,
      });
      const claimed = await send(svm, player, [claim]);
      console.log(`Claim: ${claimed.result.computeUnitsConsumed()} compute units`);
      expect(tokenBalance(svm, playerToken)).toBe(30n * USDC + surplus);
      expect(tokenBalance(svm, claimToken)).toBe(0n);
    },
  );
});

describe("the forfeiture opening time in the SDK", () => {
  it("matches the program's start rule", () => {
    expect(forfeitStart(1_000n + 6n * 3_600n, 1_000n)).toBe(1_000n + 259_200n + 604_800n);
    expect(forfeitStart(1_000n + 100n * 3_600n, 1_000n)).toBe(1_000n + 100n * 3_600n + 604_800n);
  });

  it("refuses a forfeiture opening time that does not fit a signed 64-bit integer, as the program does", () => {
    const max = 2n ** 63n - 1n;
    expect(forfeitStart(max - 604_800n, 0n)).toBe(max);
    expect(() => forfeitStart(max - 604_799n, 0n)).toThrow(/does not fit/);
    expect(forfeitStart(0n, max - 259_200n - 604_800n)).toBe(max);
    expect(() => forfeitStart(0n, max - 259_200n - 604_799n)).toThrow(/does not fit/);
    expect(() => forfeitStart(0n, max - 259_199n)).toThrow(/does not fit/);
  });
});

describe("the Draw builder and the Player's consent", () => {
  it("refuses a missing termsVersion or maxFee before it produces any instruction", async () => {
    const player = await generateKeyPairSigner();
    const attestor = await generateKeyPairSigner();
    const quote = await testQuote(
      await generateKeyPair(),
      player.address,
      player.address,
      50n * USDC,
      1_000n,
    );
    const base = {
      player,
      attestor,
      card: player.address,
      collection: player.address,
      ccPolicy: POLICY,
      usdcMint: USDC_MINT,
      poolToken: player.address,
      playerToken: player.address,
      expectedLoanNumber: 1n,
      principal: 30n * USDC,
      quote,
      windowEnd: 10_000n,
    };
    const complete = { ...base, termsVersion: 3, maxFee: 300_000n, minDeadline: 5_000n };
    await expect(getDrawInstructions(complete)).resolves.toHaveLength(3);
    // JavaScript callers do not get TypeScript's check, so each omission is tried at runtime.
    const withoutVersion = { ...base, maxFee: 300_000n, minDeadline: 5_000n } as unknown as typeof complete;
    const withoutFee = { ...base, termsVersion: 3, minDeadline: 5_000n } as unknown as typeof complete;
    const withoutDeadline = { ...base, termsVersion: 3, maxFee: 300_000n } as unknown as typeof complete;
    await expect(getDrawInstructions(withoutVersion)).rejects.toThrow(
      /termsVersion, maxFee and minDeadline are required/,
    );
    await expect(getDrawInstructions(withoutFee)).rejects.toThrow(
      /termsVersion, maxFee and minDeadline are required/,
    );
    await expect(getDrawInstructions(withoutDeadline)).rejects.toThrow(
      /termsVersion, maxFee and minDeadline are required/,
    );
  });
});
