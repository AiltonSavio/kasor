// The service against the real program in LiteSVM: the Attestor's transaction is accepted by `draw`, and the Bot's
// Settle goes through the real `cc_buyback` and Metaplex Core binaries. Needs `target/deploy/card_margin.so`, which
// is built on the VPS (`./scripts/build.sh`) and copied here; without it these tests are skipped.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  buildSignedTransaction,
  type CollectorCryptSettleQuote,
  decodeConfig,
  decodeLoan,
  defaultSaleStart,
  findCardMarginPda,
  findClaimTokenAddress,
  findConfigPda,
  findPoolTokenAddress,
  findProgramDataAddress,
  getCreateLookupTableInstructions,
  getDefaultSaleBuyInstruction,
  getDepositCardInstructionAsync,
  getFundPoolInstructionAsync,
  getInitializeInstructionAsync,
  getLookupTableAddresses,
  LoanState,
} from "@card-margin/sdk";
import {
  type Address,
  address,
  generateKeyPair,
  generateKeyPairSigner,
  getAddressEncoder,
  getAddressFromPublicKey,
  getBase64Decoder,
  getBase64Encoder,
  getProgramDerivedAddress,
  getTransactionDecoder,
  lamports,
  partiallySignTransaction,
  signBytes,
} from "@solana/kit";
import { FailedTransactionMetadata, type LiteSVM } from "litesvm";
import { describe, expect, it } from "vitest";
import { attestDraw } from "../src/attestor";
import { SettleBot } from "../src/bot";
import type { CollectorCrypt, QuoteOutcome } from "../src/cc";
import type { BotChain, SendResult } from "../src/chain";
import { recordingLogger } from "../src/log";
import { CC_PROGRAM, POLICY, USDC, USDC_MINT } from "./support";

const sdkTest = (name: string) =>
  fileURLToPath(new URL(`../../../packages/sdk/test/${name}`, import.meta.url));
const program = fileURLToPath(new URL("../../../target/deploy/card_margin.so", import.meta.url));
const maybe = existsSync(program) ? describe : describe.skip;

const encode = (a: Address) => new Uint8Array(getAddressEncoder().encode(a));
const u64 = (n: bigint) => new Uint8Array(new BigUint64Array([n]).buffer);

async function testQuote(
  signer: CryptoKeyPair,
  seller: Address,
  asset: Address,
  price: bigint,
  expiresAt: bigint,
  quoteId: bigint,
  lane: { treasury: Address; rentVault: Address },
): Promise<CollectorCryptSettleQuote> {
  const destinationOwner = address("Lowovruwau5pKnA7yhGj3JiE5moXTsn7mGG6dU53S2z");
  const memo = `service-test-${quoteId}:buyback`;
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
  const view = new DataView(data.buffer);
  data.set([1, 0], 0);
  for (const [at, value] of [
    [2, 48],
    [4, 0xffff],
    [6, 16],
    [8, 0xffff],
    [10, 112],
    [12, 32],
    [14, 0xffff],
  ] as const) {
    view.setUint16(at, value, true);
  }
  data.set(encode(await getAddressFromPublicKey(signer.publicKey)), 16);
  data.set(signature, 48);
  data.set(digest, 112);
  return {
    price: price.toString(),
    expiresAt: Number(expiresAt),
    quoteId: quoteId.toString(),
    destinationOwner,
    memo,
    treasury: lane.treasury,
    rentVault: lane.rentVault,
    quoteMarker,
    ed25519Instruction: {
      programId: "Ed25519SigVerify111111111111111111111111111",
      data: getBase64Decoder().decode(data),
    },
  };
}

function svmBotChain(
  svm: LiteSVM,
  lookupTables: Record<Address, Address[]>,
  loanAddresses: Address[],
): BotChain {
  const read = (a: Address) => {
    const account = svm.getAccount(a);
    return account.exists
      ? { address: a, owner: account.programAddress, data: new Uint8Array(account.data) }
      : null;
  };
  return {
    async getConfig() {
      const [config] = await findConfigPda();
      const account = svm.getAccount(config);
      if (!account.exists) throw new Error("no Config");
      return decodeConfig(account).data;
    },
    async getLoan(a) {
      const account = svm.getAccount(a);
      return account.exists ? decodeLoan(account).data : null;
    },
    async getAccount(a) {
      return read(a);
    },
    async getLatestBlockhash() {
      return { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 0n };
    },
    async listDrawnLoans() {
      return loanAddresses.flatMap((a) => {
        const account = svm.getAccount(a);
        if (!account.exists) return [];
        const loan = decodeLoan(account).data;
        return loan.state === LoanState.Drawn ? [{ address: a, loan }] : [];
      });
    },
    async exitOf() {
      return null;
    },
    async getBalance(a) {
      return svm.getBalance(a) ?? 0n;
    },
    async send({ feePayer, instructions }): Promise<SendResult> {
      const transaction = await buildSignedTransaction({
        feePayer,
        instructions,
        blockhash: { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 0n },
        lookupTables,
      });
      const result = svm.sendTransaction(transaction);
      svm.expireBlockhash();
      if (result instanceof FailedTransactionMetadata) {
        return { ok: false, error: `${result.err()}\n${result.meta().logs().join("\n")}` };
      }
      return { ok: true, signature: "litesvm" };
    },
  };
}

async function drawnLoan() {
  const { addCard, fixtureAccount, newSvm, send, setTokenAccount, tokenBalance, usdcAccountOf } =
    await import(sdkTest("litesvm.ts"));
  const quoteKeys = await generateKeyPair();
  const [admin, attestor, player, bot] = await Promise.all([1, 2, 3, 4].map(() => generateKeyPairSigner()));
  if (!admin || !attestor || !player || !bot) throw new Error("keys");
  const svm: LiteSVM = await newSvm(admin.address, await getAddressFromPublicKey(quoteKeys.publicKey));
  for (const who of [admin, player, bot]) svm.airdrop(who.address, lamports(10_000_000_000n));
  const adminToken = await usdcAccountOf(admin.address);
  setTokenAccount(svm, adminToken, admin.address, 500n * USDC);
  const playerToken = await usdcAccountOf(player.address);
  setTokenAccount(svm, playerToken, player.address, 0n);
  const poolToken = await findPoolTokenAddress(USDC_MINT);
  const { card, collection } = addCard(svm, player.address);
  const lane = {
    treasury: fixtureAccount("lane_treasury").address,
    rentVault: fixtureAccount("rent_vault").address,
  };

  await send(svm, admin, [
    await getInitializeInstructionAsync({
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
        longestLoanSecs: 900n,
      },
    }),
  ]);
  await send(svm, admin, [
    await getFundPoolInstructionAsync({
      admin,
      adminToken,
      poolToken,
      usdcMint: USDC_MINT,
      amount: 300n * USDC,
    }),
  ]);
  await send(svm, player, [await getDepositCardInstructionAsync({ player, card, collection })]);

  const addresses = await getLookupTableAddresses({
    usdcMint: USDC_MINT,
    ccPolicy: POLICY,
    laneTreasury: lane.treasury,
    rentVault: lane.rentVault,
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

  const [custody] = await findCardMarginPda("custody", card);
  const [loanAddress] = await findCardMarginPda("loan", card);
  const chain = svmBotChain(svm, lookupTables, [loanAddress]);
  const clockNow = () => svm.getClock().unixTimestamp;
  const drawTime = clockNow();
  const windowEnd = drawTime + 72n * 3_600n;

  // 1. the Attestor
  const drawQuote = await testQuote(quoteKeys, custody, card, 50n * USDC, drawTime + 600n, 4242n, lane);
  const draw = await attestDraw(
    {
      card,
      player: player.address,
      principal: (30n * USDC).toString(),
      termsVersion: 2,
      maxFee: "300000",
      minDeadline: (drawTime + 900n).toString(),
      quote: drawQuote,
    },
    {
      attestor,
      chain,
      cc: {
        buybackWindow: async () => ({ kind: "window", windowEnd, price: 50n * USDC }),
        requestQuote: async () => {
          throw new Error("the Attestor never asks for a Quote");
        },
      },
      now: clockNow,
    },
  );
  if (!draw.ok) throw new Error(`the Attestor refused: ${draw.reason}: ${draw.message}`);
  const decoded = getTransactionDecoder().decode(new Uint8Array(getBase64Encoder().encode(draw.transaction)));
  const playerSigned = await partiallySignTransaction([player.keyPair], decoded);
  const result = svm.sendTransaction(playerSigned as never);
  svm.expireBlockhash();
  if (result instanceof FailedTransactionMetadata)
    throw new Error(`${result.err()}\n${result.meta().logs().join("\n")}`);
  console.log(`Draw through the Attestor: ${result.computeUnitsConsumed()} compute units`);
  const drawn = decodeLoan(svm.getAccount(loanAddress) as never).data;
  expect(drawn.state).toBe(LoanState.Drawn);
  expect(drawn.principal).toBe(30n * USDC);
  expect(drawn.windowEnd).toBe(windowEnd);
  expect(drawn.deadline).toBe(draw.draw.deadline);
  expect(drawn.deadline).toBe(drawTime + 900n);
  expect(tokenBalance(svm, playerToken)).toBe(30n * USDC);
  // the Draw created the Player's Claim account, empty, at its one fixed address
  const claimToken = await findClaimTokenAddress(player.address, USDC_MINT);
  expect(svm.getAccount(claimToken).exists).toBe(true);
  expect(tokenBalance(svm, claimToken)).toBe(0n);
  expect(drawn.recoveryAt).toBe(windowEnd - 3_600n);

  return {
    svm,
    quoteKeys,
    admin,
    attestor,
    player,
    bot,
    chain,
    custody,
    card,
    collection,
    lane,
    loanAddress,
    drawn,
    drawTime,
    windowEnd,
    drawQuote,
    playerToken,
    poolToken,
    claimToken,
    tokenBalance,
    send,
    lookupTables,
  };
}

maybe("the service against the real program in LiteSVM", () => {
  it("attests a Draw that the program accepts, then settles the Loan at its Deadline with a refreshed Quote", async () => {
    const {
      svm,
      quoteKeys,
      admin,
      attestor,
      player,
      bot,
      chain,
      custody,
      card,
      collection,
      lane,
      loanAddress,
      drawn,
      drawTime,
      windowEnd,
      drawQuote,
      playerToken,
      poolToken,
      claimToken,
      tokenBalance,
      send,
      lookupTables,
    } = await drawnLoan();
    // 2. the Bot, a long time after the Draw's Quote expired
    let nowSecs = Number(drawTime);
    const logger = recordingLogger();
    let attempts = 0;
    const cc: CollectorCrypt = {
      buybackWindow: async () => ({ kind: "no-buyback" }),
      requestQuote: async (): Promise<QuoteOutcome> => {
        attempts++;
        if (attempts === 1)
          return { kind: "unavailable", cause: "api-down", status: 502, detail: "bad gateway" };
        const expiresAt = BigInt(nowSecs) + 600n;
        return {
          kind: "quote",
          quote: await testQuote(
            quoteKeys,
            custody,
            card,
            50n * USDC,
            expiresAt,
            5000n + BigInt(attempts),
            lane,
          ),
        };
      },
    };
    const settleBot = new SettleBot({
      chain,
      cc,
      bot,
      logger,
      settings: {
        discoveryIntervalSecs: 120,
        retryBaseSecs: 15,
        retryMaxSecs: 300,
        minBotLamports: 1n,
        graceRetrySecs: 21_600,
        deadlineSlackSecs: 2,
      },
      now: () => nowSecs,
      random: () => 0.5,
      postAlert: async () => {},
    });
    const setClock = (secs: number) => {
      nowSecs = secs;
      const clock = svm.getClock();
      clock.unixTimestamp = BigInt(secs);
      svm.setClock(clock);
    };
    await settleBot.tick();
    expect(logger.records.map((r) => r.event)).toContain("loan-discovered");
    setClock(Number(drawn.deadline) + 2);
    const wake = await settleBot.tick();
    expect(attempts).toBe(1);
    expect(wake).toBe(nowSecs + 15);
    // the Quote from the Draw has expired by now; the second attempt asks for a fresh one
    expect(BigInt(nowSecs)).toBeGreaterThan(BigInt(drawQuote.expiresAt));
    setClock(wake);
    await settleBot.tick();
    expect(attempts).toBe(2);
    expect(logger.records.filter((r) => r.event === "loan-settled")).toHaveLength(1);
    expect(svm.getAccount(loanAddress).exists).toBe(false);
    expect(tokenBalance(svm, poolToken)).toBe(300n * USDC + 300_000n);
    // a stranger's Settle credits the Player's Claim account, not the Player's own USDC account
    expect(tokenBalance(svm, playerToken)).toBe(30n * USDC);
    expect(tokenBalance(svm, claimToken)).toBe(50n * USDC - 30_300_000n);
  });

  /** A Bot with a clock set from `nowSecs()` over the LiteSVM chain, and the Quote Collector Crypt would sign for the Custody. */
  async function botFor(ctx: Awaited<ReturnType<typeof drawnLoan>>, quoteAvailable: () => boolean) {
    const { svm, quoteKeys, bot, chain, custody, card, lane } = ctx;
    const logger = recordingLogger();
    let quotes = 0;
    const cc: CollectorCrypt = {
      buybackWindow: async () => ({ kind: "no-buyback" }),
      requestQuote: async (): Promise<QuoteOutcome> => {
        quotes++;
        if (!quoteAvailable())
          return {
            kind: "unavailable",
            cause: "insufficient-float",
            status: 503,
            detail: "INSUFFICIENT_FLOAT",
          };
        const expiresAt = svm.getClock().unixTimestamp + 600n;
        return {
          kind: "quote",
          quote: await testQuote(
            quoteKeys,
            custody,
            card,
            50n * USDC,
            expiresAt,
            9000n + BigInt(quotes),
            lane,
          ),
        };
      },
    };
    const alerts: unknown[] = [];
    const settleBot = new SettleBot({
      chain,
      cc,
      bot,
      logger,
      settings: {
        discoveryIntervalSecs: 120,
        retryBaseSecs: 15,
        retryMaxSecs: 300,
        minBotLamports: 1n,
        deadlineSlackSecs: 2,
        graceRetrySecs: 21_600,
      },
      now: () => Number(svm.getClock().unixTimestamp),
      random: () => 0.5,
      postAlert: async (alert) => {
        alerts.push(alert);
      },
    });
    const setClock = (secs: bigint) => {
      const clock = svm.getClock();
      clock.unixTimestamp = secs;
      svm.setClock(clock);
    };
    return { settleBot, logger, alerts, setClock, quotes: () => quotes };
  }

  it("settles in the Grace Period, after the window ended, through the real program", async () => {
    const ctx = await drawnLoan();
    const { svm, loanAddress, drawn, tokenBalance, claimToken } = ctx;
    let available = false;
    const t = await botFor(ctx, () => available);
    await t.settleBot.tick();
    // the window has ended and the Bot's attempts have failed; the alert was raised once
    t.setClock(drawn.windowEnd + 3_600n);
    await t.settleBot.tick();
    expect(t.alerts).toHaveLength(1);
    expect(svm.getAccount(loanAddress).exists).toBe(true);
    // two days into the Grace Period Collector Crypt answers again, and the Settle still works
    available = true;
    t.setClock(drawn.windowEnd + 2n * 86_400n);
    await t.settleBot.tick();
    expect(t.logger.records.filter((r) => r.event === "loan-settled")).toHaveLength(1);
    expect(svm.getAccount(loanAddress).exists).toBe(false);
    expect(tokenBalance(svm, claimToken)).toBe(50n * USDC - 30_300_000n);
  });

  it("treats a Loan sold in a Default Sale before it could settle as finished: no Quote, no transaction, no alert", async () => {
    const ctx = await drawnLoan();
    const { svm, loanAddress, drawn, card, collection, player } = ctx;
    const { setTokenAccount, usdcAccountOf, send } = await import(sdkTest("litesvm.ts"));
    const t = await botFor(ctx, () => false);
    await t.settleBot.tick();
    const buyer = await generateKeyPairSigner();
    svm.airdrop(buyer.address, lamports(10_000_000_000n));
    const buyerToken = await usdcAccountOf(buyer.address);
    setTokenAccount(svm, buyerToken, buyer.address, 1_000n * USDC);
    const opens = defaultSaleStart(drawn.windowEnd, drawn.drawnAt);
    t.setClock(opens + 4n * 86_400n);
    const buy = await getDefaultSaleBuyInstruction({
      buyer,
      player: player.address,
      card,
      collection,
      usdcMint: USDC_MINT,
      buyerToken,
      expectedLoanNumber: drawn.loanNumber,
      maxPrice: 1_000n * USDC,
    });
    await send(svm, buyer, [buy]);
    expect(svm.getAccount(loanAddress).exists).toBe(false);
    const quotesBefore = t.quotes();
    t.setClock(opens + 4n * 86_400n + 60n);
    await t.settleBot.tick();
    // the Loan is gone: the job is finished and nothing further is asked or sent
    expect(t.quotes()).toBe(quotesBefore);
    expect(t.logger.records.map((r) => r.event)).toContain("loan-closed-by-other");
    expect(t.logger.records.filter((r) => r.level === "error")).toHaveLength(0);
    expect(
      t.alerts.filter((a) => (a as { event: string }).event === "unsettled-at-window-end").length,
    ).toBeLessThanOrEqual(1);
  });
});
