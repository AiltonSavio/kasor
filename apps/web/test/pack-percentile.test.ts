import { describe, expect, it } from "vitest";
import { pullStanding } from "../src/lib/packPercentile";
import type { Pack } from "../src/lib/packs";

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
    expect(pullStanding(pack, 45)?.tier).toBe("common");
    expect(pullStanding(pack, 72)?.tier).toBe("uncommon");
    expect(pullStanding(pack, 120)?.tier).toBe("rare");
    expect(pullStanding(pack, 4000)?.tier).toBe("epic");
  });
  it("takes a range's start as inside it and its end as outside", () => {
    expect(pullStanding(pack, 60)?.tier).toBe("uncommon");
    expect(pullStanding(pack, 59.99)?.tier).toBe("common");
  });
  it("says nothing for a value outside every range", () => {
    expect(pullStanding(pack, 10)).toBeUndefined();
    expect(pullStanding(pack, Number.NaN)).toBeUndefined();
  });
});
