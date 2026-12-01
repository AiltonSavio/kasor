// Ticket 77, ADR 0006: the price of each answer of a Pack Split. The prize is the Card itself, so an answer is worth the
// share of all the Card value its pulls carried, scaled to the pack's price; the prices add up exactly to the pot.
import { describe, expect, it } from "vitest";
import type { Tier } from "../src/lib/packs";
import { type CardFacts, cardFacts } from "../src/server/packSplit/answers";
import { answerOdds, priceAnswers, priceQuestion, splitQuestion } from "../src/server/packSplit/pricing";
import fixture from "./fixtures/pack-split-pulls.json";

const USDC = 1_000_000n;

describe("a Pack Split's prices", () => {
  it("gives each answer its share of the value pulled, scaled to the pack price", () => {
    // four pulls: two $10 Commons, a $20 Common and a $60 Rare; Commons carry $40 of $100, so 40% of a $25 pot
    const pulls = [10, 10, 20, 60].map((usd) => ({ valueCents: usd * 100, answer: usd >= 55 ? 1 : 0 }));
    expect(priceAnswers({ pulls, answers: 2, pot: 25n * USDC, floor: 0n })).toEqual([10n * USDC, 15n * USDC]);
  });

  it("adds up exactly to the pot, giving the rounding remainder to the dearest answer", () => {
    const pulls = [1, 1, 1].map((usd, i) => ({ valueCents: usd * 100, answer: i }));
    const prices = priceAnswers({ pulls, answers: 3, pot: 25n * USDC, floor: 0n });
    expect(prices).toEqual([8_333_334n, 8_333_333n, 8_333_333n]);
    expect(prices.reduce((a, b) => a + b)).toBe(25n * USDC);
  });

  it("gives an answer the history never saw the floor price, so a split never prices an answer at zero", () => {
    const pulls = [10, 30].map((usd) => ({ valueCents: usd * 100, answer: 0 }));
    const prices = priceAnswers({ pulls, answers: 2, pot: 25n * USDC, floor: 250_000n });
    expect(prices).toEqual([24_750_000n, 250_000n]);
  });

  it("keeps every answer at the floor or above, even one the first floor pushed below it", () => {
    // value shares 0.01%, 1%, 40% and 58.99% of a $25 pot, with a $0.25 floor (the review's case)
    const pulls = [1, 100, 4000, 5899].map((cents, answer) => ({ valueCents: cents, answer }));
    expect(priceAnswers({ pulls, answers: 4, pot: 25n * USDC, floor: 250_000n })).toEqual([
      250_000n,
      250_000n,
      9_899_989n,
      14_600_011n,
    ]);
  });

  it("refuses to price from no history at all", () => {
    expect(() => priceAnswers({ pulls: [], answers: 2, pot: 25n * USDC, floor: 0n })).toThrow(
      "No pulls to price this question from.",
    );
  });
});

// Collector Crypt's $50 Pokémon machine (pokemon_50), as GET /api/machines listed it on 2026-12-01
const POKEMON_50 = {
  price: 50,
  tiers: [
    { key: "common", odds: 0.8, from: 30, to: 60, stock: 0 },
    { key: "uncommon", odds: 0.15, from: 60, to: 110, stock: 0 },
    { key: "rare", odds: 0.04, from: 110, to: 250, stock: 0 },
    { key: "epic", odds: 0.01, from: 250, to: 5001, stock: 0 },
  ] satisfies Tier[],
};
const pulls = fixture.pulls.map((p) => cardFacts(p.attributes));
const POT = 50n * USDC;

describe("pricing a question from a machine's real pulls", () => {
  // the expected prices split the pot by value sums read by hand from the 25 fixture pulls
  it("Gen 1: the 12 Gen 1 Cards carried $1,492 and the other 13 $567", () => {
    const question = splitQuestion("gen1", POKEMON_50);
    expect(question.answers).toEqual(["Gen 1 Pokémon", "Anything else"]);
    expect(priceQuestion(question, pulls, POT)).toEqual([36_231_181n, 13_768_819n]);
  });

  it("Beat the pack: 10 Cards worth $50 or more carried $1,482, the rest $577", () => {
    const question = splitQuestion("beat-the-pack", POKEMON_50);
    expect(question.answers).toEqual(["Under $50", "$50 or more"]);
    expect(question.bounds).toEqual([0n, 50n * USDC]);
    expect(priceQuestion(question, pulls, POT)).toEqual([14_011_656n, 35_988_344n]);
  });

  it("Grade: PSA 10 $1,125, PSA 9 $212, PSA 8 or lower $144, not PSA $578", () => {
    const question = splitQuestion("grade", POKEMON_50);
    expect(question.answers).toEqual(["PSA 10", "PSA 9", "PSA 8 or lower", "Not PSA"]);
    expect(priceQuestion(question, pulls, POT)).toEqual([27_319_088n, 5_148_130n, 3_496_843n, 14_035_939n]);
  });

  it("Tier: bounds start at each tier's lower edge, and the pulls in each tier price it", () => {
    const question = splitQuestion("tier", POKEMON_50);
    expect(question.answers).toEqual(["Common", "Uncommon", "Rare", "Epic"]);
    expect(question.bounds).toEqual([0n, 60n * USDC, 110n * USDC, 250n * USDC]);
    const synthetic = [30, 40, 50, 60, 70, 80, 120, 130, 140, 300, 400, 500].map((usd) => card(usd));
    expect(priceQuestion(question, synthetic, POT)).toEqual([
      3_125_000n,
      5_468_750n,
      10_156_250n,
      31_250_000n,
    ]);
  });

  it("prices only from pulls it can read for the question, never counting an unreadable one as an answer", () => {
    // three Pikachu and three Cards with no readable name: no readable pull ever made "Anything else" true
    const unreadable = { ...card(30), name: "" };
    const six = [card(30), card(30), card(30), unreadable, unreadable, unreadable];
    expect(priceQuestion(splitQuestion("gen1", POKEMON_50), six, POT)).toBeUndefined();
  });

  it("is not offered when an answer happened fewer than 3 times, since nobody would take it and the split would never fill", () => {
    // the 25 pulls hold one Epic (Mew EX)
    expect(priceQuestion(splitQuestion("tier", POKEMON_50), pulls, POT)).toBeUndefined();
  });

  it("gives each answer's share of the pulls in whole percents that add up to 100", () => {
    // counted by hand from the 25 fixture pulls: 12 Gen 1 and 13 others; PSA 10 11, PSA 9 4, PSA 8 or lower 3, not PSA 7
    expect(answerOdds(splitQuestion("gen1", POKEMON_50), pulls)).toEqual([48, 52]);
    expect(answerOdds(splitQuestion("grade", POKEMON_50), pulls)).toEqual([44, 16, 12, 28]);
    // a third each for Common, Uncommon and Rare, none Epic: the spare percent goes to the first of the equal remainders
    expect(answerOdds(splitQuestion("tier", POKEMON_50), [card(30), card(70), card(120)])).toEqual([
      34, 33, 33, 0,
    ]);
  });

  it("refuses a machine whose tier ranges do not rise", () => {
    const tiers = POKEMON_50.tiers.map((t) => (t.key === "rare" ? { ...t, from: 60 } : t));
    expect(() => splitQuestion("tier", { ...POKEMON_50, tiers })).toThrow(
      "This machine's tiers do not rise.",
    );
  });
});

function card(usd: number): CardFacts {
  return {
    name: "Pikachu",
    category: "Pokemon",
    gradingCompany: "PSA",
    grade: "10",
    insuredValueCents: usd * 100,
  };
}
