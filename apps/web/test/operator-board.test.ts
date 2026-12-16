import { MPL_CORE_PROGRAM_ADDRESS } from "@kasor/sdk";
import {
  generateKeyPairSigner,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getTransactionDecoder,
  signTransaction,
} from "@solana/kit";
import { describe, expect, it } from "vitest";
import type { OperatorSale } from "@/server/checkout/operator";
import type { SaleRead } from "@/server/checkout/routes";
import { analyse } from "@/server/operator/analytics";
import { type ChainStatus, payoutFate } from "@/server/operator/payoutFate";
import { buildPayout, signedPayout } from "@/server/operator/payoutTx";
import { inRounds, type Partner, payoutPlan, TRANSFERS_PER_TRANSACTION } from "@/server/operator/plan";
import { checkRow, repeated } from "@/server/operator/verify";

// The record owes Ben $0.75 and Carla $0.25. Before paying, the operator board checks every row against the chain
// from its own machine, leaves out whoever cannot be paid this round, and builds one transaction for the rest.
const KASOR = "KasoR11111111111111111111111111111111111111";
const ANA = "8xAnA1111111111111111111111111111111111111";
const BEN = "9xBen2222222222222222222222222222222222222";
const CARLA = "7xCar4444444444444444444444444444444444444";
const VAULT = "A4ahkivAG4NoZAE8Sy4qv8nn2DU9yoXRQcttuCeGtTJv";
const USDC = "Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr";
const CARD = "CardAna333333333333333333333333333333333333";

const partner = (wallet: string, over: Partial<Partner> = {}): Partner => ({
  wallet,
  owed: 750_000n,
  unverified: 0n,
  paid: 0n,
  inFlight: 0n,
  hasUsdcAccount: true,
  switchedOff: false,
  ...over,
});

describe("this round's payouts", () => {
  const rules = { minimum: 500_000n, payer: KASOR };

  it("pays each wallet everything it is still owed, less what it was already paid", () => {
    expect(payoutPlan([partner(BEN), partner(CARLA, { owed: 2_000_000n, paid: 1_250_000n })], rules)).toEqual(
      {
        pay: [
          { wallet: CARLA, amount: 750_000n },
          { wallet: BEN, amount: 750_000n },
        ],
        skipped: [],
      },
    );
  });

  it("leaves a wallet for a later round, with the reason", () => {
    const plan = payoutPlan(
      [
        partner("small", { owed: 499_999n }),
        partner("no-account", { hasUsdcAccount: false }),
        partner("off", { switchedOff: true }),
        partner("in-flight", { inFlight: 250_000n }),
        partner("doubtful", { unverified: 125_000n }),
        partner(KASOR),
        partner("settled", { paid: 750_000n }),
      ],
      rules,
    );
    expect(plan.pay).toEqual([]);
    expect(Object.fromEntries(plan.skipped.map((s) => [s.wallet, [s.why, s.amount]]))).toEqual({
      small: ["below-minimum", 499_999n],
      "no-account": ["no-usdc-account", 750_000n],
      off: ["switched-off", 750_000n],
      "in-flight": ["payout-in-flight", 500_000n],
      doubtful: ["unverified-rows", 750_000n],
      [KASOR]: ["is-the-payer", 750_000n],
    });
  });

  it("never pays a wallet twice while a payout to it is unsettled, nor more than it is owed", () => {
    expect(payoutPlan([partner(BEN, { paid: 500_000n, inFlight: 250_000n })], rules)).toEqual({
      pay: [],
      skipped: [],
    });
    expect(payoutPlan([partner(BEN, { paid: 900_000n })], rules).pay).toEqual([]);
  });

  it("splits a long round into transactions of at most the measured size", () => {
    expect(inRounds(Array.from({ length: 40 }, (_, i) => i)).map((r) => r.length)).toEqual([18, 18, 4]);
  });
});

describe("a row of the record checked against the chain", () => {
  const row = {
    purchase: "p1",
    wallet: ANA,
    price: "25000000",
    paymentSignature: "pay",
    card: CARD as string | null,
    saleSignature: null as string | null,
  };
  // Ana's Card leaves her wallet in an MPL Core transfer: the instruction the sale check looks for.
  const moved = [{ program: MPL_CORE_PROGRAM_ADDRESS, accounts: [CARD, ANA, VAULT] }];
  const read = (over: Partial<SaleRead>): SaleRead => ({
    failed: false,
    signers: [ANA],
    instructions: [],
    usdcChange: { [ANA]: -25_000_000n },
    blockTime: 1,
    slot: 1n,
    ...over,
  });
  const sale = read({
    signers: [ANA, VAULT],
    instructions: moved,
    usdcChange: { [ANA]: 21_000_000n, [VAULT]: -21_000_000n },
  });
  const check = (r: typeof row, payment?: SaleRead, sold?: SaleRead) =>
    checkRow(r, { payment, sale: sold }, [VAULT]);

  it("holds when the buyer signed a payment of exactly the pack's price", () => {
    expect(check(row, read({}))).toEqual({ ok: true });
  });

  it("holds a sold row when the buyer signed a transaction that moved the Card and the buyback paid", () => {
    expect(check({ ...row, saleSignature: "sale" }, read({}), sale)).toEqual({ ok: true });
  });

  it("holds a Card sold with its swap in one transaction: the buyback's USDC goes straight into the swap", () => {
    // ADR 0017: Ana signs the sale and the swap together, so her USDC rises and falls by the same amount.
    const POOL = "Poo1555555555555555555555555555555555555555";
    // The checkout's own proof (session.ts) asks only Ana to sign: the buyback's payer need not co-sign it.
    const withSwap = read({
      signers: [ANA],
      instructions: moved,
      usdcChange: { [VAULT]: -21_000_000n, [POOL]: 21_000_000n },
    });
    expect(check({ ...row, saleSignature: "sale" }, read({}), withSwap)).toEqual({ ok: true });
    const nobodyPaid = read({
      signers: [ANA],
      instructions: moved,
      usdcChange: { [POOL]: 21_000_000n, [ANA]: -21_000_000n },
    });
    expect(check({ ...row, saleSignature: "sale" }, read({}), nobodyPaid)).toEqual({
      ok: false,
      fault: "the sale was not paid by the vault's buyback",
    });
  });

  it("names the fault of a payment the chain does not bear out", () => {
    const faults = [
      check(row, undefined),
      check(row, read({ failed: true })),
      check(row, read({ signers: [BEN] })),
      check(row, read({ usdcChange: { [ANA]: -24_000_000n } })),
      check({ ...row, paymentSignature: null as unknown as string }, read({})),
    ].map((c) => (c.ok ? "ok" : c.fault));
    expect(faults).toEqual([
      "the chain has no finalized payment with this signature",
      "the payment failed on chain",
      "the buyer did not sign the payment",
      "the payment did not take the pack's price from the buyer",
      "the row names no payment",
    ]);
  });

  it("names the fault of a sale the chain does not bear out", () => {
    const sold = { ...row, saleSignature: "sale" };
    const faults = [
      check(sold, read({}), undefined),
      check(sold, read({}), { ...sale, failed: true }),
      check(sold, read({}), { ...sale, signers: [VAULT] }),
      check(
        sold,
        read({}),
        read({ signers: [ANA, BEN], usdcChange: { [ANA]: 21_000_000n, [BEN]: -21_000_000n } }),
      ),
      check(sold, read({}), { ...sale, instructions: [] }),
      check({ ...sold, card: null }, read({}), sale),
    ].map((c) => (c.ok ? "ok" : c.fault));
    expect(faults).toEqual([
      "the chain has no finalized sale with this signature",
      "the sale failed on chain",
      "the buyer did not sign the sale",
      "the sale was not paid by the vault's buyback",
      "the sale did not move the Pack's Card",
      "the row names no Card",
    ]);
  });

  it("finds rows that claim one payment or one sale twice", () => {
    expect([
      ...repeated([
        { purchase: "a", paymentSignature: "pay-1", saleSignature: null },
        { purchase: "b", paymentSignature: "pay-2", saleSignature: "sale-1" },
        { purchase: "c", paymentSignature: "pay-1", saleSignature: "sale-1" },
      ]),
    ]).toEqual(["a", "c", "b"]);
  });
});

describe("a payout transaction", () => {
  const blockhash = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";

  it("carries the payout memo and fits a full round in one transaction", async () => {
    const payer = await generateKeyPairSigner();
    const lines = await Promise.all(
      Array.from({ length: TRANSFERS_PER_TRANSACTION }, async (_, i) => ({
        wallet: (await generateKeyPairSigner()).address as string,
        amount: 500_000n + BigInt(i),
      })),
    );
    const built = await buildPayout({
      payer: payer.address,
      lines,
      usdcMint: USDC,
      decimals: 6,
      blockhash,
      lastValidBlockHeight: 100n,
    });
    const wire = getBase64Encoder().encode(built.wire);
    expect(wire.length).toBeLessThanOrEqual(1232);
    expect(new TextDecoder().decode(built.messageBytes)).toContain("kasor:payout");
    const tx = getTransactionDecoder().decode(wire);
    expect(Object.keys(tx.signatures)).toEqual([payer.address]);
  });

  it("is sent only when the wallet signed exactly the message that was built", async () => {
    const payer = await generateKeyPairSigner();
    const of = { payer: payer.address, usdcMint: USDC, decimals: 6, blockhash, lastValidBlockHeight: 100n };
    const built = await buildPayout({ ...of, lines: [{ wallet: BEN_WALLET, amount: 750_000n }] });
    const other = await buildPayout({ ...of, lines: [{ wallet: BEN_WALLET, amount: 750_001n }] });
    const unsigned = getBase64Encoder().encode(built.wire);
    expect(signedPayout(unsigned, built.messageBytes, payer.address)).toBeUndefined();
    const sign = async (wire: string) => {
      const tx = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
      const signed = await signTransaction([payer.keyPair], tx);
      return getBase64Encoder().encode(getBase64EncodedWireTransaction(signed));
    };
    expect(signedPayout(await sign(built.wire), built.messageBytes, payer.address)).toHaveLength(64);
    expect(signedPayout(await sign(other.wire), built.messageBytes, payer.address)).toBeUndefined();
  });
});
const BEN_WALLET = "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T";

describe("sales at a glance", () => {
  const T = Date.parse("2026-12-15T10:00:00Z");
  const sale = (over: Partial<OperatorSale>): OperatorSale => ({
    purchase: "p",
    reservedAt: T,
    wallet: ANA,
    pack: "pokemon_25",
    price: "25000000",
    paymentSignature: "pay",
    delivered: true,
    resolved: false,
    channel: "kasor",
    ...over,
  });

  it("counts delivered packs by day, pack and door, the Cards sold back, and the Pack Fee owed to Kasor", () => {
    const a = analyse(
      [
        sale({}),
        sale({
          channel: "page",
          page: "frog",
          wallet: BEN,
          sold: { amount: "21000000", signature: "s", at: 1 },
        }),
        sale({
          channel: "app",
          app: "ben-perps",
          pack: "pokemon_50",
          price: "50000000",
          reservedAt: T + 86_400_000,
        }),
        sale({ delivered: false }),
        sale({ resolved: true }),
      ],
      200,
    );
    expect(a.total).toEqual({ packs: 3, volume: 100_000_000n, sold: 1, soldFor: 21_000_000n });
    expect(a.buyers).toBe(2);
    // 1% of each pack ($0.25, $0.25, $0.50) and 1% more of the $25 pack whose Card was sold.
    expect(a.packFee).toBe(1_250_000n);
    expect(Object.keys(a.byDay)).toEqual(["2026-12-15", "2026-12-16"]);
    expect(a.byPack.pokemon_25.packs).toBe(2);
    expect(a.byChannel).toMatchObject({
      kasor: { packs: 1 },
      page: { packs: 1, sold: 1 },
      app: { packs: 1 },
    });
    expect(a.byPage).toEqual({ frog: { packs: 1, volume: 25_000_000n, sold: 1, soldFor: 21_000_000n } });
    expect(Object.keys(a.byApp)).toEqual(["ben-perps"]);
  });
});

describe("what became of a payout that was sent", () => {
  const status = (seen: ChainStatus) => ({ status: async () => seen });

  it("is paid or dead only on finalized history", async () => {
    expect(await payoutFate("sig", status({ confirmationStatus: "finalized", err: null }))).toBe("paid");
    expect(await payoutFate("sig", status({ confirmationStatus: "finalized", err: "x" }))).toBe("never");
  });

  it("stays open on a confirmed success or failure, which a dropped fork can still undo", async () => {
    expect(await payoutFate("sig", status({ confirmationStatus: "confirmed", err: null }))).toBe("open");
    expect(await payoutFate("sig", status({ confirmationStatus: "confirmed", err: "x" }))).toBe("open");
    expect(await payoutFate("sig", status({ confirmationStatus: "processed", err: null }))).toBe("open");
  });

  it("stays open while the chain does not show it, however long ago it expired", async () => {
    // Behind a load balancer no read proves Ben's payout absent: a lagging node has not seen its block, a newer one has
    // dropped it from its status cache, and history can have gaps. Calling a landed payout dead pays Ben twice.
    expect(await payoutFate("sig", status(null))).toBe("open");
  });
});
