import { describe, expect, it } from "vitest";
import { SPEC_LIMITS } from "../src/lib/borrow";
import { NETWORKS } from "../src/lib/config";
import { noOfferWords, ripAgainOffer } from "../src/lib/ripAgain";

const usdc = (dollars: number) => BigInt(Math.round(dollars * 1_000_000));
const PACK_25 = { price: usdc(25), inStock: true };

describe("what a Card can fund towards another pack", () => {
  it("Ana's $38 Card funds a $25 pack in full: borrow $25.00, fee $0.25, repay $25.25", () => {
    expect(ripAgainOffer({ buyback: usdc(38), limits: SPEC_LIMITS, pack: PACK_25, walletUsdc: 0n })).toEqual({
      ok: true,
      borrow: usdc(25),
      topUp: 0n,
      fee: usdc(0.25),
      repay: usdc(25.25),
      limit: undefined,
    });
  });

  it("a $20 Card borrows its most, $18.00, and the wallet adds the other $7.00", () => {
    expect(
      ripAgainOffer({ buyback: usdc(20), limits: SPEC_LIMITS, pack: PACK_25, walletUsdc: usdc(10) }),
    ).toEqual({
      ok: true,
      borrow: usdc(18),
      topUp: usdc(7),
      fee: usdc(0.18),
      repay: usdc(18.18),
      limit: "card",
    });
  });

  it("offers nothing when the wallet cannot add the rest, and says how much more it needs", () => {
    expect(
      ripAgainOffer({ buyback: usdc(20), limits: SPEC_LIMITS, pack: PACK_25, walletUsdc: usdc(5) }),
    ).toEqual({
      ok: false,
      reason: "wallet-short",
      borrow: usdc(18),
      short: usdc(2),
      limit: "card",
    });
  });

  it("offers nothing on a $5 Card, which lends $4.50, below the smallest amount to borrow", () => {
    expect(
      ripAgainOffer({ buyback: usdc(5), limits: SPEC_LIMITS, pack: PACK_25, walletUsdc: usdc(100) }),
    ).toEqual({
      ok: false,
      reason: "card-too-small",
      smallest: usdc(5),
    });
  });

  it("offers nothing when the Pool holds less than the smallest amount to borrow, and blames the Pool", () => {
    const limits = { ...SPEC_LIMITS, poolFunds: usdc(3) };
    expect(ripAgainOffer({ buyback: usdc(38), limits, pack: PACK_25, walletUsdc: usdc(100) })).toEqual({
      ok: false,
      reason: "pool-short",
      smallest: usdc(5),
    });
  });

  it("when the Pool has $10 left, a $38 Card borrows $10 and the wallet adds $15", () => {
    const limits = { ...SPEC_LIMITS, poolFunds: usdc(10) };
    expect(ripAgainOffer({ buyback: usdc(38), limits, pack: PACK_25, walletUsdc: usdc(15) })).toMatchObject({
      ok: true,
      borrow: usdc(10),
      topUp: usdc(15),
      limit: "pool",
    });
  });

  it("on mainnet's launch settings a $100 Card borrows the $35 a Loan allows towards a $50 pack", () => {
    const limits = { ...SPEC_LIMITS, ...NETWORKS.mainnet.limits };
    const pack = { price: usdc(50), inStock: true };
    expect(ripAgainOffer({ buyback: usdc(100), limits, pack, walletUsdc: usdc(15) })).toEqual({
      ok: true,
      borrow: usdc(35),
      topUp: usdc(15),
      fee: usdc(0.35),
      repay: usdc(35.35),
      limit: "loan",
    });
    expect(ripAgainOffer({ buyback: usdc(100), limits, pack, walletUsdc: 0n })).toEqual({
      ok: false,
      reason: "wallet-short",
      borrow: usdc(35),
      short: usdc(15),
      limit: "loan",
    });
  });

  it("offers nothing for a pack that costs less than the smallest amount to borrow, which a Draw would refuse", () => {
    const limits = { ...SPEC_LIMITS, minDraw: usdc(30) };
    expect(ripAgainOffer({ buyback: usdc(100), limits, pack: PACK_25, walletUsdc: usdc(100) })).toEqual({
      ok: false,
      reason: "pack-below-smallest",
      smallest: usdc(30),
    });
  });

  it("offers nothing for a pack that is out of stock", () => {
    const pack = { price: usdc(25), inStock: false };
    expect(ripAgainOffer({ buyback: usdc(38), limits: SPEC_LIMITS, pack, walletUsdc: usdc(100) })).toEqual({
      ok: false,
      reason: "empty",
    });
  });
});

describe("why a Card offers no pack, in plain words", () => {
  it("names the amount the wallet is short, and the limit that kept the Card from covering the pack", () => {
    expect(
      noOfferWords({ ok: false, reason: "wallet-short", borrow: usdc(35), short: usdc(15), limit: "loan" }),
    ).toBe(
      "Your Card can borrow $35.00 towards this pack, the most one Loan allows. Add $15.00 to your wallet to rip it.",
    );
    expect(
      noOfferWords({ ok: false, reason: "wallet-short", borrow: usdc(10), short: usdc(15), limit: "pool" }),
    ).toBe(
      "Your Card can borrow $10.00 towards this pack, what the Pool can lend right now. Add $15.00 to your wallet to rip it.",
    );
    expect(
      noOfferWords({ ok: false, reason: "wallet-short", borrow: usdc(18), short: usdc(2), limit: "card" }),
    ).toBe("Your Card can borrow $18.00 towards this pack. Add $2.00 to your wallet to rip it.");
  });

  it("says the Card is too small, the Pool is short, or the pack is empty", () => {
    expect(noOfferWords({ ok: false, reason: "card-too-small", smallest: usdc(5) })).toBe(
      "This Card is too small to borrow against: the smallest amount to borrow is $5.00.",
    );
    expect(noOfferWords({ ok: false, reason: "pool-short", smallest: usdc(5) })).toBe(
      "The Pool cannot lend the smallest amount, $5.00, right now. Try again later.",
    );
    expect(noOfferWords({ ok: false, reason: "empty" })).toBe("This pack is sold out right now.");
    expect(noOfferWords({ ok: false, reason: "pack-below-smallest", smallest: usdc(30) })).toBe(
      "This pack costs less than the smallest amount to borrow, $30.00.",
    );
  });
});
