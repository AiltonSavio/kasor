import { describe, expect, it } from "vitest";
import type { Tier } from "@/lib/packs";
import { packSide, readPackValues } from "@/server/packOrPump/packSide";

const tier = (key: Tier["key"], odds: number, from: number, to: number): Tier => ({
  key,
  odds,
  from,
  to,
  stock: 0,
});
const pack = {
  code: "pokemon_25",
  name: "Pokémon Meadow",
  price: 25,
  buybackPct: 80,
  tiers: [
    tier("common", 0.75, 10, 30),
    tier("uncommon", 0.2, 30, 60),
    tier("rare", 0.05, 60, 150),
    tier("epic", 0, 150, 1000),
  ],
};

describe("packSide: what a pull of the pack pays back, from the Cards it holds and its stated odds", () => {
  it("weights each Card by its tier's odds shared among the tier's Cards, at the pack's buyback share", () => {
    // Worked by hand. Back on a $25 pull at 80%: commons $10 -> $8 (0.32) and $20 -> $16 (0.64), 37.5% each;
    // uncommons $40 -> $32 (1.28), 20%; rare $100 -> $80 (3.2), 5%.
    const side = packSide(pack, { common: [10, 20], uncommon: [40], rare: [100], epic: [] });
    expect(side?.bands).toEqual({ lostOverHalf: 0.375, lostSome: 0.375, aboutEven: 0.2, doubled: 0.05 });
    expect(side?.typical).toBe(0.64);
    expect(side?.worst).toBe(0.32);
    expect(side?.best).toBe(3.2);
    // 0.375 x 0.32 + 0.375 x 0.64 + 0.2 x 1.28 + 0.05 x 3.2 = 0.776
    expect(side?.average).toBeCloseTo(0.776, 6);
  });

  it("says nothing of a pack whose tier with odds holds no Card", () => {
    expect(packSide(pack, { common: [10], uncommon: [], rare: [100] })).toBeUndefined();
  });
});

describe("readPackValues: a pack's whole listing, tier by tier", () => {
  it("reads every page of each tier the pack can pull, and the insured value of each Card", async () => {
    const asked: string[] = [];
    const values = await readPackValues(pack, async (code, tier, cursor) => {
      asked.push(`${code} ${tier} ${cursor ?? ""}`);
      if (tier === "common" && !cursor) return { nfts: [{ insured_value: "12.5" }], next: "c2" };
      if (tier === "common") return { nfts: [{ insured_value: 20 }] };
      return { nfts: [{ insured_value: tier === "rare" ? 90 : 45 }] };
    });
    expect(values).toEqual({ common: [12.5, 20], uncommon: [45], rare: [90] });
    expect(asked).toEqual([
      "pokemon_25 common ",
      "pokemon_25 common c2",
      "pokemon_25 uncommon ",
      "pokemon_25 rare ",
    ]);
  });
});
