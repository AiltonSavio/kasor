import { describe, expect, it } from "vitest";
import { pullStanding } from "../src/lib/packPercentile";
import type { Pack } from "../src/lib/packs";

// The $50 One Piece machine's published odds and tier ranges (devnet /api/machines, saved 2026-11-22).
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

describe("where a pull sits in the pack, from the published odds and tier ranges", () => {
  it("a common is better than none of the other tiers' pulls", () => {
    expect(pullStanding(pack, 45)).toMatchObject({ tier: "common", betterThanPct: 0, tierPct: 80 });
  });
  it("an uncommon is better than every common pull: 80%", () => {
    expect(pullStanding(pack, 72)).toMatchObject({ tier: "uncommon", betterThanPct: 80, tierPct: 15 });
  });
  it("a rare is better than 95%", () => {
    expect(pullStanding(pack, 120)).toMatchObject({ tier: "rare", betterThanPct: 95 });
  });
  it("an epic is better than 99%", () => {
    expect(pullStanding(pack, 4000)).toMatchObject({ tier: "epic", betterThanPct: 99 });
  });
  it("takes a range's start as inside it and its end as outside", () => {
    expect(pullStanding(pack, 60)?.tier).toBe("uncommon");
    expect(pullStanding(pack, 59.99)?.tier).toBe("common");
  });
  it("gives the multiple of the pack price from the insured value", () => {
    expect(pullStanding(pack, 265)?.timesPackPrice).toBeCloseTo(5.3, 5);
  });
  it("says nothing for a value outside every range", () => {
    expect(pullStanding(pack, 10)).toBeUndefined();
    expect(pullStanding(pack, Number.NaN)).toBeUndefined();
  });
});
