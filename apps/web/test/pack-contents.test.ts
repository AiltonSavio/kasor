import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { chipsFor, filterPacks } from "../src/lib/packFilter";
import {
  candidates,
  FRANCHISE_SHARE_MIN,
  franchiseShareMin,
  MIXED,
  packMix,
  parseMachines,
  type StockCounts,
  TIER_KEYS,
  withContents,
} from "../src/lib/packs";
import machines from "./fixtures/pack-core-machines-devnet.json";

const packs = parseMachines(machines);

/** A reading where every tier is `share` Pokémon and the rest One Piece. */
const pokemonAt = (share: number): StockCounts => ({
  tiers: TIER_KEYS.map(() => ({
    n: 1000,
    categories: { Pokemon: Math.round(share * 1000), "One Piece": 1000 - Math.round(share * 1000) },
  })),
});
/** Readings for the Pokémon packs named; every other pack has none, and keeps its name. */
const readings =
  (shares: Record<string, number>) =>
  (code: string): StockCounts | undefined => {
    const share = shares[code];
    return share === undefined ? undefined : pokemonAt(share);
  };
/** Devnet's Pokémon packs that matter here: the two $25 packs, pokemon_50 and pokemon_1000 read in full. */
const DEVNET = { pokemon_25: 0.85, eipokemon_25: 0.82, pokemon_50: 1, pokemon_1000: 0.997 };
const share = readings(DEVNET);

describe("the share of a pack's cards that are each franchise", () => {
  it("weighs each tier's counts by the tier's odds, leaving out a tier with no Cards", () => {
    const pack = { tiers: packs[0]?.tiers ?? [] };
    const mix = packMix(pack, {
      tiers: [
        { n: 100, categories: { Pokemon: 100 } },
        { n: 100, categories: { Pokemon: 29, "One Piece": 71 } },
        { n: 100, categories: { Pokemon: 79, Lorcana: 21 } },
        { n: 0, categories: {} },
      ],
    });
    expect(pack.tiers.map((t) => t.odds)).toEqual([0.75, 0.2, 0.04, 0.01]);
    expect(mix).toEqual([
      { id: "pokemon", label: "Pokémon", share: expect.closeTo((0.75 + 0.2 * 0.29 + 0.04 * 0.79) / 0.99, 9) },
      { id: "onepiece", label: "One Piece", share: expect.closeTo((0.2 * 0.71) / 0.99, 9) },
      { id: "lorcana", label: "Lorcana", share: expect.closeTo((0.04 * 0.21) / 0.99, 9) },
    ]);
  });

  it("has no share for a reading taken before Cards were counted by franchise", () => {
    expect(packMix(packs[0] ?? { tiers: [] }, { tiers: TIER_KEYS.map(() => ({ n: 10 })) })).toBeUndefined();
  });

  it("is read from the stock alone: no checked-in verdict holds a franchise share", () => {
    const verdicts = JSON.parse(
      readFileSync(new URL("../src/server/pack-core.json", import.meta.url), "utf8"),
    ) as Record<string, Record<string, object>>;
    const entries = Object.values(verdicts).flatMap((network) => Object.entries(network));
    expect(entries.length).toBeGreaterThan(30);
    expect(entries.filter(([, verdict]) => "franchise" in verdict).map(([code]) => code)).toEqual([]);
  });
});

describe("a pack whose cards are mostly something else is a Mixed Pack", () => {
  it("the two $25 Pokémon packs (82% and 85% Pokémon) stay Pokémon, the all-Pokémon pokemon_50 too", () => {
    const out = withContents(packs, share, "devnet");
    for (const code of ["pokemon_25", "eipokemon_25", "pokemon_50"]) {
      expect(out.find((p) => p.code === code)?.category.id).toBe("pokemon");
    }
    expect(FRANCHISE_SHARE_MIN).toBe(0.9);
    expect(franchiseShareMin("pokemon_25", "devnet")).toBe(0.5);
  });

  it("every other pack keeps the 9-in-10 rule: a pokemon_1000 at 87% is Mixed on devnet, at 99.7% it is Pokémon", () => {
    const out = withContents(packs, readings({ ...DEVNET, pokemon_1000: 0.867 }), "devnet");
    expect(out.find((p) => p.code === "pokemon_1000")?.category).toEqual(MIXED);
    expect(withContents(packs, share, "devnet").find((p) => p.code === "pokemon_1000")?.category.id).toBe(
      "pokemon",
    );
    expect(franchiseShareMin("pokemon_1000", "devnet")).toBe(0.9);
    expect(franchiseShareMin("onepiece_250", "devnet")).toBe(0.9);
  });

  it("mainnet keeps the 9-in-10 rule for every pack, the two $25 Pokémon codes included", () => {
    const out = withContents(packs, readings({ pokemon_25: 0.85, eipokemon_25: 0.85 }), "mainnet");
    for (const code of ["pokemon_25", "eipokemon_25"]) {
      const p = out.find((x) => x.code === code);
      expect(p?.category).toEqual(MIXED);
      expect(p?.name).toBe("Mixed Trinket");
    }
    expect(franchiseShareMin("pokemon_25", "mainnet")).toBe(0.9);
  });

  it("a pack under half its franchise becomes a Mixed Pack, keeping its price", () => {
    const out = withContents(packs, readings({ pokemon_25: 0.4 }), "devnet");
    const p25 = out.find((p) => p.code === "pokemon_25");
    expect(p25?.category).toEqual(MIXED);
    expect(p25?.name).toBe("Mixed Trinket");
    expect(p25?.price).toBe(25);
  });

  it("a pack with no stock reading keeps its name; Mixed has its own chip", () => {
    const out = withContents(packs, () => undefined, "devnet");
    expect(out.find((p) => p.code === "pokemon_25")?.category.id).toBe("pokemon");
    expect(MIXED.chip).toBe("mixed");
  });
});

describe("the two $25 Pokémon packs (QA P13)", () => {
  const list = candidates(withContents(packs, share, "devnet"), {}, true);

  it("both sit under the Pokémon chip, each with its own name (ticket 71)", () => {
    const shown = filterPacks(list, "pokemon").filter((p) => p.price === 25);
    expect(shown.map((p) => [p.code, p.name]).sort()).toEqual([
      ["eipokemon_25", "Pokémon Riverbank"],
      ["pokemon_25", "Pokémon Meadow"],
    ]);
    expect(chipsFor(list).map((c) => c.id)).toContain("pokemon");
  });
});
