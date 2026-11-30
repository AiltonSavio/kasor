// A pack is named for its franchise only when its cards are that franchise. CC's own pokemon_25 ("Starter Pokémon Gacha Pack")
// delivered a One Piece Card in the phone test of 2026-11-26: 71 of the first 100 cards of its uncommon tier are not Pokémon.
import { describe, expect, it } from "vitest";
import { chipsFor, filterPacks } from "../src/lib/packFilter";
import {
  candidates,
  FRANCHISE_SHARE_MIN,
  franchiseShare,
  franchiseShareMin,
  MIXED,
  parseMachines,
  withContents,
} from "../src/lib/packs";
import { checkedInFranchise } from "../src/server/packCoreVerdicts";
import machines from "./fixtures/pack-core-machines-devnet.json";

const packs = parseMachines(machines);
const share = (code: string) => checkedInFranchise("devnet", code);

describe("the share of a pack's cards that are its franchise", () => {
  it("weights each tier's sample by the tier's odds, leaving out a tier with no sample", () => {
    const odds = { common: 0.75, uncommon: 0.2, rare: 0.04, epic: 0.01 };
    const s = franchiseShare(
      [
        { tier: "common", match: 100, n: 100 },
        { tier: "uncommon", match: 29, n: 100 },
        { tier: "rare", match: 79, n: 100 },
        { tier: "epic", match: 0, n: 0 },
      ],
      odds,
    );
    expect(s).toBeCloseTo((0.75 + 0.2 * 0.29 + 0.04 * 0.79) / 0.99, 6);
    expect(franchiseShare([], odds)).toBeUndefined();
  });
});

describe("a pack whose cards are mostly something else is a Mixed Pack", () => {
  it("the two $25 Pokémon packs (82% and 85% Pokémon) stay Pokémon, the all-Pokémon pokemon_50 too", () => {
    const out = withContents(packs, share, "devnet");
    for (const code of ["pokemon_25", "eipokemon_25", "pokemon_50"]) {
      expect(out.find((p) => p.code === code)?.category.id).toBe("pokemon");
    }
    expect(share("pokemon_25")).toBeLessThan(0.9);
    expect(FRANCHISE_SHARE_MIN).toBe(0.9);
    expect(franchiseShareMin("pokemon_25", "devnet")).toBe(0.5);
  });

  it("every other pack keeps the 9-in-10 rule: pokemon_1000 (87%) and onepiece_250 stay Mixed on devnet", () => {
    const out = withContents(packs, share, "devnet");
    expect(out.find((p) => p.code === "pokemon_1000")?.category).toEqual(MIXED);
    expect(franchiseShareMin("pokemon_1000", "devnet")).toBe(0.9);
    expect(franchiseShareMin("onepiece_250", "devnet")).toBe(0.9);
  });

  it("mainnet keeps the 9-in-10 rule for every pack, the two $25 Pokémon codes included", () => {
    const out = withContents(
      packs,
      (code) => (["pokemon_25", "eipokemon_25"].includes(code) ? 0.85 : 1),
      "mainnet",
    );
    for (const code of ["pokemon_25", "eipokemon_25"]) {
      const p = out.find((x) => x.code === code);
      expect(p?.category).toEqual(MIXED);
      expect(p?.name).toBe("Mixed Pack");
    }
    expect(franchiseShareMin("pokemon_25", "mainnet")).toBe(0.9);
  });

  it("a pack under half its franchise becomes a Mixed Pack, keeping its price", () => {
    const out = withContents(packs, (code) => (code === "pokemon_25" ? 0.4 : 1), "devnet");
    const p25 = out.find((p) => p.code === "pokemon_25");
    expect(p25?.category).toEqual(MIXED);
    expect(p25?.name).toBe("Mixed Pack");
    expect(p25?.price).toBe(25);
  });

  it("a pack with no checked-in contents keeps its name; Mixed has its own chip", () => {
    const out = withContents(packs, () => undefined, "devnet");
    expect(out.find((p) => p.code === "pokemon_25")?.category.id).toBe("pokemon");
    expect(MIXED.chip).toBe("mixed");
  });
});

describe("the two $25 Pokémon packs (QA P13)", () => {
  const names = { pokemon_25: "Starter Pokémon Gacha Pack", eipokemon_25: "EI Pokemon $25" };
  const list = candidates(withContents(packs, share, "devnet"), names, true, "devnet");

  it("both sit under the Pokémon chip, with different names", () => {
    const shown = filterPacks(list, "pokemon").filter((p) => p.price === 25);
    expect(shown.map((p) => p.code).sort()).toEqual(["eipokemon_25", "pokemon_25"]);
    expect(new Set(shown.map((p) => p.name)).size).toBe(2);
    expect(shown.find((p) => p.code === "pokemon_25")?.name).toBe("Starter Pokémon Pack");
    expect(shown.find((p) => p.code === "eipokemon_25")?.name).toBe("Pokémon Pack");
    expect(chipsFor(list).map((c) => c.id)).toContain("pokemon");
  });

  it("a pack that has the name to itself keeps it", () => {
    expect(list.find((p) => p.code === "pokemon_50")?.name).toBe("Pokémon Pack");
  });
});

describe("pack names on mainnet are untouched (QA P13)", () => {
  it("two packs of one category and price keep their plain name outside devnet", () => {
    const names = { pokemon_25: "Starter Pokémon Gacha Pack", eipokemon_25: "EI Pokemon $25" };
    const asPokemon = packs.map((p) => ({
      ...p,
      category: packs.find((q) => q.code === "pokemon_50")?.category ?? p.category,
    }));
    const list = candidates(asPokemon, names, true, "mainnet");
    const twenty5 = list.filter((p) => ["pokemon_25", "eipokemon_25"].includes(p.code));
    expect(twenty5.map((p) => p.name)).toEqual(["Pokémon Pack", "Pokémon Pack"]);
  });

  it("a devnet pack outside the two $25 codes is not renamed either", () => {
    const names = { pokemon_1000: "Big Pokémon Gacha Pack" };
    const first = packs.find((p) => p.code === "pokemon_1000");
    if (!first) throw new Error("fixture lacks pokemon_1000");
    const twin = { ...first, code: "other_1000" };
    const list = candidates([first, twin], names, true, "devnet");
    expect(list.map((p) => p.name)).toEqual([first.name, first.name]);
  });
});
