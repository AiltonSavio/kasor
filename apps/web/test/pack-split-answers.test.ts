// Ticket 77, ADR 0006: which answer a pulled Card makes true, under the published rules `pack-split-answers-v1`. The Cards
// are real mainnet pulls from Collector Crypt's feed (fixture), plus named cases the feed sample did not hold.
import { describe, expect, it } from "vitest";
import {
  ANSWER_RULES,
  type CardFacts,
  cardFacts,
  GEN1,
  GRADE,
  gen1Answer,
  gradeAnswer,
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
    expect(ANSWER_RULES).toBe("pack-split-answers-v3");
  });

  it("v3 reads a plain name (a newer Card with no year and number), up to any grader in it", () => {
    // devnet split 17, 2026-12-01: "Mega Dragonite EX" waited under v2 for want of a title
    expect(gen1Answer(cardFacts([{ trait_type: "Category", value: "Pokemon" }], "Mega Dragonite EX"))).toBe(
      GEN1.first,
    );
    // only the title before the grader is read: a trainer from the 151 set is not Mew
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
    expect(gradeAnswer(pulled("Gloom"))).toBe(GRADE.psa10); // "GEM MT 10", without the hyphen
    expect(gradeAnswer(pulled("Xerneas"))).toBe(GRADE.psa9);
    expect(gradeAnswer(pulled("Pikachu V-Union"))).toBe(GRADE.psa8OrLower);
    expect(gradeAnswer(pulled("Full Art/Charizard Vstar"))).toBe(GRADE.psa8OrLower);
    expect(gradeAnswer(pulled("Venusaur EX"))).toBe(GRADE.notPsa); // CGC 7
    expect(gradeAnswer(pulled("Ho-Oh"))).toBe(GRADE.notPsa); // CGC Pristine 10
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
    expect(valueAnswer(pulled("Plusle").insuredValueCents, tiers)).toBe(1); // $41
    expect(valueAnswer(pulled("Mew EX").insuredValueCents, tiers)).toBe(3); // $715
  });
});
