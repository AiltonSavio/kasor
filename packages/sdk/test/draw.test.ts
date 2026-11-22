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
  decodeLoan,
  defaultSaleStart,
  findCardMarginPda,
  findClaimTokenAddress,
  findPoolTokenAddress,
  findProgramDataAddress,
  getClaimToWalletInstruction,
  getCreateLookupTableInstructions,
  getDefaultSaleBuyInstruction,
  getDepositCardInstructionAsync,
  getDrawInstructions,
  getFundPoolInstructionAsync,
  getInitializeInstructionAsync,
  getLookupTableAddresses,
  getSettleInstructions,
  LoanState,
  salePrice,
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
  it.each(["the Player", "a stranger", "a buyer after the grace period"] as const)(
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
      await send(svm, admin, [initialize]);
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

      if (settler === "a buyer after the grace period") {
        const buyer = await generateKeyPairSigner();
        svm.airdrop(buyer.address, lamports(1_000_000_000n));
        const buyerToken = await usdcAccountOf(buyer.address);
        setTokenAccount(svm, buyerToken, buyer.address, 1_000n * USDC);
        const start = defaultSaleStart(decoded.windowEnd, decoded.drawnAt);
        const clock = svm.getClock();
        clock.unixTimestamp = start + 172_800n;
        svm.setClock(clock);
        const debt = 30_300_000n;
        const price = salePrice(decoded.floor, debt, 172_800n);
        expect(price).toBe(100n * USDC);
        const buy = [
          await getDefaultSaleBuyInstruction({
            buyer,
            player: player.address,
            card,
            collection,
            usdcMint: USDC_MINT,
            buyerToken,
            expectedLoanNumber: 1n,
            maxPrice: price,
          }),
        ];
        const sizeOf = async (tables?: Record<Address, Address[]>) =>
          transactionSize(
            await buildSignedTransaction({
              feePayer: buyer,
              instructions: buy,
              blockhash: { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 0n },
              lookupTables: tables,
            }),
          );
        console.log(
          `Default Sale buy: ${await sizeOf()} bytes without a lookup table, ${await sizeOf(lookupTables)} with one`,
        );
        const bought = await send(svm, buyer, buy, lookupTables);
        console.log(`Default Sale buy: ${bought.result.computeUnitsConsumed()} compute units`);
        expect(tokenBalance(svm, poolToken)).toBe(300n * USDC + 300_000n);
        expect(tokenBalance(svm, buyerToken)).toBe(1_000n * USDC - price);
        expect(tokenBalance(svm, await findClaimTokenAddress(player.address, USDC_MINT))).toBe(price - debt);
        expect(svm.getAccount(loanAddress).exists).toBe(false);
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

describe("the Sale Price in the SDK", () => {
  it("matches the program's curve and start rule", () => {
    const [floor, debt] = [51_000_000n, 30_300_000n];
    const day = 172_800n;
    expect(salePrice(floor, debt, 0n)).toBe(204_000_000n);
    expect(salePrice(floor, debt, day)).toBe(102_000_000n);
    expect(salePrice(floor, debt, day / 2n)).toBe(153_000_000n);
    expect(salePrice(floor, debt, 2n * day)).toBe(51_000_000n);
    expect(salePrice(floor, debt, 1n)).toBe(204_000_000n - 102_000_000n / day);
    expect(salePrice(floor, debt, 10n * day)).toBe(debt);
    // Odd Floor (audit finding): the same numbers as the Rust test `an_odd_floor_follows_the_integer_shift_rule`.
    const [odd, oddDebt] = [51_000_001n, 10_100_000n];
    expect(salePrice(odd, oddDebt, 0n)).toBe(204_000_004n);
    expect(salePrice(odd, oddDebt, day)).toBe(102_000_002n);
    expect(salePrice(odd, oddDebt, 2n * day)).toBe(51_000_001n);
    expect(salePrice(odd, oddDebt, 3n * day)).toBe(25_500_000n);
    expect(salePrice(odd, oddDebt, 2n * day + day / 2n)).toBe(38_250_001n);
    expect(salePrice(18_446_744_073_709_551_615n, debt, 0n)).toBe(4n * 18_446_744_073_709_551_615n);
    expect(defaultSaleStart(1_000n + 6n * 3_600n, 1_000n)).toBe(1_000n + 259_200n + 604_800n);
    expect(defaultSaleStart(1_000n + 100n * 3_600n, 1_000n)).toBe(1_000n + 100n * 3_600n + 604_800n);
  });

  it("refuses a sale opening time that does not fit a signed 64-bit integer, as the program does", () => {
    const max = 2n ** 63n - 1n;
    expect(defaultSaleStart(max - 604_800n, 0n)).toBe(max);
    expect(() => defaultSaleStart(max - 604_799n, 0n)).toThrow(/does not fit/);
    expect(defaultSaleStart(0n, max - 259_200n - 604_800n)).toBe(max);
    expect(() => defaultSaleStart(0n, max - 259_200n - 604_799n)).toThrow(/does not fit/);
    expect(() => defaultSaleStart(0n, max - 259_199n)).toThrow(/does not fit/);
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
    const complete = { ...base, termsVersion: 2, maxFee: 300_000n, minDeadline: 5_000n };
    await expect(getDrawInstructions(complete)).resolves.toHaveLength(3);
    // JavaScript callers do not get TypeScript's check, so each omission is tried at runtime.
    const withoutVersion = { ...base, maxFee: 300_000n, minDeadline: 5_000n } as unknown as typeof complete;
    const withoutFee = { ...base, termsVersion: 2, minDeadline: 5_000n } as unknown as typeof complete;
    const withoutDeadline = { ...base, termsVersion: 2, maxFee: 300_000n } as unknown as typeof complete;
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
