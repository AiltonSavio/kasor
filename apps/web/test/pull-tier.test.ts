import { describe, expect, it } from "vitest";
import type { Pack } from "../src/lib/packs";
import { pullTier } from "../src/lib/pullTier";

const pack = {
  code: "onepiece_50",
  name: "One Piece Pack",
  price: 50,
  buybackPct: 85,
  tiers: [
    { key: "common", odds: 0.8, from: 30, to: 60 },
    { key: "uncommon", odds: 0.15, from: 60, to: 110 },
    { key: "rare", odds: 0.04, from: 110, to: 250 },
    { key: "epic", odds: 0.01, from: 250, to: 5001 },
  ],
} as unknown as Pack;

describe("which tier of its pack a pull sits in, from the published tier ranges", () => {
  it("finds the tier whose range holds the insured value", () => {
    expect(pullTier(pack, 45)).toBe("common");
    expect(pullTier(pack, 72)).toBe("uncommon");
    expect(pullTier(pack, 120)).toBe("rare");
    expect(pullTier(pack, 4000)).toBe("epic");
  });
  it("takes a range's start as inside it and its end as outside", () => {
    expect(pullTier(pack, 60)).toBe("uncommon");
    expect(pullTier(pack, 59.99)).toBe("common");
  });
  it("says nothing for a value outside every range", () => {
    expect(pullTier(pack, 10)).toBeUndefined();
    expect(pullTier(pack, Number.NaN)).toBeUndefined();
  });
});
