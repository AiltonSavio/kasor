import { describe, expect, it } from "vitest";
import { CORE_SHARE_MIN, coreVerdict, MIN_STATED_PULLS, oneInN } from "../src/lib/coreShare";

const odds = { common: 0.8, uncommon: 0.15, rare: 0.04, epic: 0.01 };
const tiers = (c: number, u: number, r: number, e: number, n = 100) => [
  { tier: "common" as const, supported: c, n },
  { tier: "uncommon" as const, supported: u, n },
  { tier: "rare" as const, supported: r, n },
  { tier: "epic" as const, supported: e, n },
];

describe("the thresholds", () => {
  it("are 90% and 20 stated pulls", () => {
    expect(CORE_SHARE_MIN).toBe(0.9);
    expect(MIN_STATED_PULLS).toBe(20);
  });
});

describe("the share of the last pulls that are Core", () => {
  it("shows a machine whose stated pulls are at least 90% Core, by the pulls", () => {
    const v = coreVerdict({ pulls: { supported: 48, unsupported: 2, unknown: 0 }, odds });
    expect(v).toEqual({ shown: true, share: 0.96, method: "pulls" });
  });
  it("hides one below 90%: 43 of 50 is 86%", () => {
    expect(coreVerdict({ pulls: { supported: 43, unsupported: 7, unknown: 0 }, odds })).toEqual({
      shown: false,
      share: 0.86,
      method: "pulls",
    });
  });
  it("sits exactly on the line: 45 of 50 is 90% and is shown", () => {
    expect(coreVerdict({ pulls: { supported: 45, unsupported: 5, unknown: 0 }, odds }).shown).toBe(true);
  });
  it("does not count a pull whose standard is not stated, either way", () => {
    const v = coreVerdict({ pulls: { supported: 24, unsupported: 1, unknown: 25 }, odds });
    expect(v).toMatchObject({ method: "pulls", share: 0.96, shown: true });
  });
});

describe("falling back to the odds-weighted share of the tier samples", () => {
  it("is used when fewer than 20 of the pulls state their standard", () => {
    const v = coreVerdict({
      pulls: { supported: 0, unsupported: 0, unknown: 12 },
      tiers: tiers(100, 100, 100, 9),
      odds,
    });
    expect(v.method).toBe("odds");
    expect(v.share).toBeCloseTo(0.8 + 0.15 + 0.04 + 0.01 * 0.09, 6);
    expect(v.shown).toBe(true);
  });
  it("is used when there are no pulls at all", () => {
    expect(coreVerdict({ pulls: undefined, tiers: tiers(100, 100, 100, 100), odds })).toMatchObject({
      method: "odds",
      shown: true,
      share: 1,
    });
  });
  it("hides a machine whose weighted share is under 90%: eipokemon_100's 91% on devnet is shown, 85% is not", () => {
    expect(coreVerdict({ pulls: undefined, tiers: tiers(100, 61, 98, 0), odds }).shown).toBe(true);
    expect(coreVerdict({ pulls: undefined, tiers: tiers(80, 100, 100, 100), odds })).toMatchObject({
      shown: false,
      method: "odds",
    });
  });
  it("weights by the tiers that have a sample, leaving a tier with no cards out", () => {
    const v = coreVerdict({
      pulls: undefined,
      tiers: [
        { tier: "common", supported: 100, n: 100 },
        { tier: "uncommon", supported: 50, n: 100 },
        { tier: "rare", supported: 0, n: 0 },
        { tier: "epic", supported: 0, n: 0 },
      ],
      odds,
    });
    expect(v.share).toBeCloseTo((0.8 * 1 + 0.15 * 0.5) / 0.95, 6);
  });
  it("prefers the pulls when enough state their standard, even with tier samples at hand", () => {
    const v = coreVerdict({
      pulls: { supported: 20, unsupported: 0, unknown: 30 },
      tiers: tiers(0, 0, 0, 0),
      odds,
    });
    expect(v).toMatchObject({ method: "pulls", share: 1, shown: true });
  });
});

describe("unknown stays unknown", () => {
  it("says nothing when there are neither enough stated pulls nor tier samples", () => {
    expect(coreVerdict({ pulls: { supported: 3, unsupported: 0, unknown: 47 }, odds })).toEqual({
      shown: undefined,
      share: undefined,
      method: "unknown",
    });
    expect(coreVerdict({ pulls: undefined, odds })).toEqual({
      shown: undefined,
      share: undefined,
      method: "unknown",
    });
    expect(coreVerdict({ pulls: undefined, tiers: tiers(0, 0, 0, 0, 0), odds }).method).toBe("unknown");
  });
});

describe("the line on the pack screen", () => {
  it("is 1 in N from the share, rounded to a whole number", () => {
    expect(oneInN(0.96)).toBe(25);
    expect(oneInN(0.9)).toBe(10);
    expect(oneInN(0.86)).toBe(7);
    expect(oneInN(0.995)).toBe(200);
  });
  it("is nothing at 100%, or without a share", () => {
    expect(oneInN(1)).toBeUndefined();
    expect(oneInN(undefined)).toBeUndefined();
  });

  it("is not compressed-only when an unconfirmed pNFT is in the figure: 45 Core, 1 cnft, 4 unconfirmed pNFT", () => {
    const v = coreVerdict({
      pulls: { supported: 45, unsupported: 1, unknown: 0, unconfirmedPnft: 4, compressed: 1 },
      odds,
    });
    expect(v).toEqual({ shown: true, share: 0.9, method: "pulls", includesUnconfirmed: true });
  });
});
