import { describe, expect, it } from "vitest";
import { type CardFacts, cardFacts } from "../src/server/packSplit/answers";
import {
  answerOf,
  askedOn,
  STOCK_QUESTIONS,
  type StockQuestion,
  stockQuestion,
} from "../src/server/packSplit/questions";

const question = (id: string) => stockQuestion(id) as StockQuestion;
const asked = (code: string) => STOCK_QUESTIONS.filter((q) => askedOn(q, code)).map((q) => q.id);
const card = (fullName: string, category: string): CardFacts =>
  cardFacts([{ trait_type: "Category", value: category }], fullName);

describe("the questions each pack type is asked", () => {
  it("asks How rare is it? on every pack, and each pack type its own questions", () => {
    expect(asked("eipokemon_50")).toEqual(["rarity", "types", "region", "family"]);
    expect(asked("eionepiece_100")).toEqual(["rarity", "crew"]);
    expect(asked("eiriftbound_50")).toEqual(["rarity", "role"]);
    expect(asked("eibaseball_250")).toEqual(["rarity", "era"]);
    expect(asked("eibasketball_25")).toEqual(["rarity", "era"]);
    expect(asked("eifootball_1000")).toEqual(["rarity", "era"]);
  });

  it("asks a Pokémon pack the Pokémon questions by its code, even when its Cards make it show as Mixed", () => {
    expect(asked("pokemon_25")).toEqual(["rarity", "types", "region", "family"]);
  });
});

describe("the Answer a pulled Card makes true", () => {
  it("Pikachu: single type, Kanto, Water and Sky", () => {
    const pikachu = card("2023 #25 Pikachu PSA 10 Crown Zenith", "Pokemon");
    expect(answerOf(question("types"), pikachu, null)).toBe(0);
    expect(answerOf(question("region"), pikachu, null)).toBe(0);
    expect(answerOf(question("family"), pikachu, null)).toBe(1);
  });

  it("Luffy is a Straw Hat; Boa Hancock is not", () => {
    expect(
      answerOf(question("crew"), card("2025 #040 Monkey D. Luffy PSA 10 One Piece OP11", "One Piece"), null),
    ).toBe(0);
    expect(
      answerOf(question("crew"), card("2024 #013 Boa Hancock PSA 10 One Piece", "One Piece"), null),
    ).toBe(1);
  });

  it("Ezreal is Damage; a rune is with the Casters", () => {
    const rift = (name: string) =>
      card(`2025 #1 ${name} PSA 10 Riftbound: League of Legends Ogn-Origins`, "Riftbound");
    expect(answerOf(question("role"), rift("Ezreal - Prodigal Explorer"), null)).toBe(1);
    expect(answerOf(question("role"), rift("Fury Rune"), null)).toBe(2);
  });

  it("a 2023 Card under eras cut at 2022, 2024 and 2025 is in 2022 to 2023", () => {
    const ohtani = card("2023 #17 Shohei Ohtani PSA 10 Topps Chrome", "Baseball");
    expect(answerOf(question("era"), ohtani, null, [2022, 2024, 2025])).toBe(1);
    expect(answerOf(question("era"), ohtani, null, [2024])).toBe(0);
  });

  it("rarity is decided by the count read when the Card is confirmed, under the split's cuts", () => {
    const pikachu = card("2023 #25 Pikachu PSA 10 Crown Zenith", "Pokemon");
    expect(answerOf(question("rarity"), pikachu, 11_760, [300, 2_000, 7_500])).toBe(0);
    expect(answerOf(question("rarity"), pikachu, null, [300, 2_000, 7_500])).toBe(3);
  });
});
