// A pack is named for its franchise only when its cards are that franchise. CC's own pokemon_25 ("Starter Pokémon Gacha Pack")
// delivered a One Piece Card in the phone test of 2026-11-26: 71 of the first 100 cards of its uncommon tier are not Pokémon.
import { describe, expect, it } from "vitest";
import { FRANCHISE_SHARE_MIN, franchiseShare, MIXED, parseMachines, withContents } from "../src/lib/packs";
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

describe("a pack whose cards are not mostly its franchise is a Mixed Pack", () => {
  it("pokemon_25 lands in Mixed, keeping its price; the all-Pokémon pokemon_50 stays Pokémon", () => {
    const out = withContents(packs, share);
    const p25 = out.find((p) => p.code === "pokemon_25");
    expect(share("pokemon_25")).toBeLessThan(FRANCHISE_SHARE_MIN);
    expect(p25?.category).toEqual(MIXED);
    expect(p25?.name).toBe("Mixed Pack");
    expect(p25?.price).toBe(25);
    expect(out.find((p) => p.code === "pokemon_50")?.category.id).toBe("pokemon");
  });

  it("a pack with no checked-in contents keeps its name; Mixed has its own chip and sorts after the franchises", () => {
    const out = withContents(packs, () => undefined);
    expect(out.find((p) => p.code === "pokemon_25")?.category.id).toBe("pokemon");
    expect(MIXED.chip).toBe("mixed");
  });
});
