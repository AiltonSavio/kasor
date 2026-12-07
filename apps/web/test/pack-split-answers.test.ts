import { describe, expect, it } from "vitest";
import {
  ANSWER_RULES,
  type CardFacts,
  cardFacts,
  GEN1,
  GRADE,
  gen1Answer,
  gradeAnswer,
  POPULATION_CUTS,
  populationOf,
  RARITY,
  rarityAnswer,
  TYPES,
  typesAnswer,
  valueAnswer,
} from "../src/server/packSplit/answers";
import fixture from "./fixtures/pack-split-pulls.json";

const USDC = 1_000_000n;

function pulled(cardName: string): CardFacts {
  const pull = fixture.pulls.find((p) =>
    p.attributes.some((a) => a.trait_type === "Card Name" && a.value === cardName),
  );
  if (!pull) throw new Error(`no pull named ${cardName} in the fixture`);
  return cardFacts(pull.attributes);
}

const card = (facts: Partial<CardFacts>): CardFacts => ({
  name: "Pikachu",
  category: "Pokemon",
  gradingCompany: "PSA",
  grade: "GEM MT 10",
  insuredValueCents: 2_500,
  ...facts,
});

describe("the published answer rules", () => {
  it("names its version, so a split records which rules decided it", () => {
    expect(ANSWER_RULES).toBe("pack-split-answers-v4");
  });

  it("v3 reads a plain name (a newer Card with no year and number), up to any grader in it", () => {
    expect(gen1Answer(cardFacts([{ trait_type: "Category", value: "Pokemon" }], "Mega Dragonite EX"))).toBe(
      GEN1.first,
    );
    expect(
      gen1Answer(
        cardFacts([{ trait_type: "Category", value: "Pokemon" }], "Erika's Invitation PSA 9 Mew EN-151"),
      ),
    ).not.toBe(GEN1.first);
  });

  it("v3 reads every name v2 read the same way", () => {
    const full = "2023 #080 Slowbro PSA 10 Pokemon 151";
    expect(cardFacts([], full).name).toBe("Slowbro");
  });

  it("reads a pulled Card's facts from its metadata", () => {
    expect(pulled("Venusaur EX")).toEqual({
      name: "Venusaur EX",
      category: "Pokemon",
      gradingCompany: "CGC",
      grade: "NEAR MINT 7",
      insuredValueCents: 22_500,
    });
  });
});

describe("Grade", () => {
  it("sorts real pulls into PSA 10, PSA 9, PSA 8 or lower, and not PSA", () => {
    expect(gradeAnswer(pulled("Mew EX"))).toBe(GRADE.psa10);
    expect(gradeAnswer(pulled("Gloom"))).toBe(GRADE.psa10);
    expect(gradeAnswer(pulled("Xerneas"))).toBe(GRADE.psa9);
    expect(gradeAnswer(pulled("Pikachu V-Union"))).toBe(GRADE.psa8OrLower);
    expect(gradeAnswer(pulled("Full Art/Charizard Vstar"))).toBe(GRADE.psa8OrLower);
    expect(gradeAnswer(pulled("Venusaur EX"))).toBe(GRADE.notPsa);
    expect(gradeAnswer(pulled("Ho-Oh"))).toBe(GRADE.notPsa);
  });

  it("counts a half grade below 9, and a PSA Card with no number, as PSA 8 or lower", () => {
    expect(gradeAnswer(card({ grade: "NM-MT+ 8.5" }))).toBe(GRADE.psa8OrLower);
    expect(gradeAnswer(card({ grade: "AUTHENTIC" }))).toBe(GRADE.psa8OrLower);
  });

  it("counts a Card with no grading company as not PSA", () => {
    expect(gradeAnswer(card({ gradingCompany: "", grade: "" }))).toBe(GRADE.notPsa);
  });
});

describe("Gen 1", () => {
  it("finds the Pokémon in real Card names, whatever surrounds it", () => {
    for (const name of [
      "Venusaur EX",
      "Pikachu V-Union",
      "Mew EX",
      "Meowth EX",
      "Team Rocket's Meowth",
      "Full Art/Charizard Vstar",
      "Dark Hypno-Holo",
      "Gloom",
      "Raichu",
    ]) {
      expect(gen1Answer(pulled(name)), name).toBe(GEN1.first);
    }
    for (const name of [
      "Xerneas",
      "Ho-Oh",
      "Rayquaza-Holo",
      "Donphan",
      "Mega Lucario ex",
      "Paldean Wooper",
    ]) {
      expect(gen1Answer(pulled(name)), name).toBe(GEN1.later);
    }
  });

  it("reads Mr. Mime, Farfetch'd and Nidoran as first-generation", () => {
    for (const name of ["Mr. Mime", "Farfetch'd", "Nidoran♀", "Nidoran ♂"]) {
      expect(gen1Answer(card({ name })), name).toBe(GEN1.first);
    }
  });

  it("reads the longest name first: Porygon-Z is a later Pokémon, Porygon is Gen 1", () => {
    expect(gen1Answer(card({ name: "Porygon-Z" }))).toBe(GEN1.later);
    expect(gen1Answer(card({ name: "Porygon" }))).toBe(GEN1.first);
  });

  it("gives a Mega or regional form its species' generation", () => {
    expect(gen1Answer(card({ name: "Mega Charizard X ex" }))).toBe(GEN1.first);
    expect(gen1Answer(card({ name: "Alolan Vulpix" }))).toBe(GEN1.first);
    expect(gen1Answer(card({ name: "Galarian Zigzagoon" }))).toBe(GEN1.later);
  });

  it("lets the first Pokémon named decide a Card that names two", () => {
    expect(gen1Answer(card({ name: "Pikachu & Zekrom GX" }))).toBe(GEN1.first);
    expect(gen1Answer(card({ name: "Reshiram & Charizard GX" }))).toBe(GEN1.later);
  });

  it("calls an item named after a Pokémon (a Doll, a Bag, a Phone) not a Pokémon", () => {
    for (const name of ["Clefairy Doll", "Eevee Bag", "Rotom Phone"]) {
      expect(gen1Answer(card({ name })), name).toBe(GEN1.notPokemon);
    }
    expect(gen1Answer(card({ name: "Clefairy" }))).toBe(GEN1.first);
  });

  it("calls a trainer Card, or a Card outside Pokémon, not a Pokémon", () => {
    expect(gen1Answer(card({ name: "Professor's Research" }))).toBe(GEN1.notPokemon);
    expect(gen1Answer(card({ name: "Bukayo Saka", category: "Football" }))).toBe(GEN1.notPokemon);
  });
});

describe("value questions", () => {
  it("picks the answer whose range holds the insured value, lower bound included, as the program does", () => {
    const beatThePack = [0n, 25n * USDC];
    expect(valueAnswer(2_499, beatThePack)).toBe(0);
    expect(valueAnswer(2_500, beatThePack)).toBe(1);
    const tiers = [0n, 30n * USDC, 100n * USDC, 500n * USDC];
    expect(valueAnswer(pulled("Plusle").insuredValueCents, tiers)).toBe(1);
    expect(valueAnswer(pulled("Mew EX").insuredValueCents, tiers)).toBe(3);
  });
});

describe("How rare is it?", () => {
  const cuts = [300, 2_000, 7_500];

  it("puts a PSA 10 Pikachu with 11,760 graded copies in Common, as the eipokemon_50 walk-through says", () => {
    expect(rarityAnswer(11_760, cuts)).toBe(RARITY.common);
  });

  it("puts each count in the band whose lower cut it reaches, the cut itself included", () => {
    expect(rarityAnswer(7_500, cuts)).toBe(RARITY.common);
    expect(rarityAnswer(7_499, cuts)).toBe(RARITY.uncommon);
    expect(rarityAnswer(2_000, cuts)).toBe(RARITY.uncommon);
    expect(rarityAnswer(1_999, cuts)).toBe(2);
    expect(rarityAnswer(300, cuts)).toBe(2);
    expect(rarityAnswer(299, cuts)).toBe(3);
    expect(rarityAnswer(0, cuts)).toBe(3);
  });

  it("counts a Card with no population as Rare, the last seat, however many seats the pack has", () => {
    expect(rarityAnswer(null, cuts)).toBe(3);
    expect(rarityAnswer(null, [300, 2_000])).toBe(2);
    expect(rarityAnswer(null, [300])).toBe(1);
  });

  it("chooses cuts from one fixed list of round numbers", () => {
    expect(POPULATION_CUTS).toEqual([
      1, 2, 3, 4, 5, 6, 8, 10, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200, 250, 300, 400, 500, 750, 1_000,
      1_500, 2_000, 3_000, 5_000, 7_500, 10_000, 20_000,
    ]);
  });

  it("reads the population from Collector Crypt's record of the Card, and none from a record without one", () => {
    expect(
      populationOf({ population: { grade: "g10", gradePopulation: 11_760, totalPopulation: 80_000 } }),
    ).toBe(11_760);
    expect(populationOf({ population: null })).toBeNull();
    expect(populationOf({ population: { gradePopulation: "lots" } })).toBeNull();
    expect(populationOf({ population: { gradePopulation: -1 } })).toBeNull();
    expect(populationOf({})).toBeNull();
  });
});

describe("Single or dual type?", () => {
  it("reads Pikachu as single type and Charizard as dual (Fire and Flying)", () => {
    expect(typesAnswer(card({ name: "Pikachu" }))).toBe(TYPES.single);
    expect(typesAnswer(card({ name: "Charizard-Holo 1st Edition" }))).toBe(TYPES.dual);
    expect(typesAnswer(card({ name: "Dark Gengar" }))).toBe(TYPES.dual);
  });

  it("gives a Mega or regional form its species' own types", () => {
    expect(typesAnswer(card({ name: "Mega Charizard X EX" }))).toBe(TYPES.dual);
    expect(typesAnswer(card({ name: "Alolan Vulpix" }))).toBe(TYPES.single);
  });

  it("counts a trainer Card, an item named after a Pokémon, or a Card outside Pokémon as single", () => {
    expect(typesAnswer(card({ name: "Professor's Research" }))).toBe(TYPES.single);
    expect(typesAnswer(card({ name: "Pikachu Doll" }))).toBe(TYPES.single);
    expect(typesAnswer(card({ name: "Charizard", category: "One Piece" }))).toBe(TYPES.single);
  });
});
