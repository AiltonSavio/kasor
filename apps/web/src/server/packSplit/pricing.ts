// The price of each answer of a Pack Split (ticket 77, ADR 0006). The prize is the Card, so an answer is worth the share of
// all the Card value that the machine's recent pulls carried for it, scaled to the pack's price. Prices are in micro-USDC
// and add up exactly to the pot.
import type { Pack } from "@/lib/packs";
import { type CardFacts, GEN1, gen1Answer, gradeAnswer, readable, valueAnswer } from "./answers";

/** One past pull of the machine: its Card's insured value and which answer of the question it made true. */
export type PricedPull = { valueCents: number; answer: number };

export function priceAnswers(input: {
  pulls: readonly PricedPull[];
  answers: number;
  pot: bigint;
  /** The least an answer costs, so an answer the history rarely or never saw is never free. */
  floor: bigint;
}): bigint[] {
  const { answers, pot, floor } = input;
  const totals = Array.from({ length: answers }, () => 0n);
  for (const pull of input.pulls) {
    if (pull.answer >= 0 && pull.answer < answers) totals[pull.answer] += BigInt(Math.round(pull.valueCents));
  }
  const total = totals.reduce((a, b) => a + b, 0n);
  if (total === 0n) throw new Error("No pulls to price this question from.");

  // answers whose share would fall below the floor cost the floor and the rest of the pot is shared by value, again until
  // that sharing pushes no other answer below the floor
  const atFloor = totals.map(() => false);
  let prices: bigint[] = [];
  for (;;) {
    const shared = totals.reduce((sum, t, i) => (atFloor[i] ? sum : sum + t), 0n);
    const rest = pot - BigInt(atFloor.filter(Boolean).length) * floor;
    prices = totals.map((t, i) => (atFloor[i] ? floor : shared === 0n ? 0n : (rest * t) / shared));
    const under = prices.map((p, i) => !atFloor[i] && p < floor);
    if (!under.includes(true)) break;
    under.forEach((u, i) => {
      if (u) atFloor[i] = true;
    });
  }
  const dearest = prices.reduce((best, p, i) => (p > prices[best] ? i : best), 0);
  prices[dearest] += pot - prices.reduce((a, b) => a + b, 0n);
  return prices;
}

/** The questions a split can ask (ADR 0006). */
export type QuestionId = "tier" | "beat-the-pack" | "grade" | "gen1";

export const QUESTION_ATTESTED = 0;
export const QUESTION_VALUE = 1;
/** An answer the history shows fewer times than this is one nobody would take, so the question is not offered. */
export const MIN_PULLS_PER_ANSWER = 3;
/** The least an answer costs, as a share of the pot in basis points. */
export const FLOOR_BPS = 100n;

/** A question as one machine asks it: its answers in order, how the program checks it, and the rule that decides it. */
export type SplitQuestion = {
  id: QuestionId;
  /** The question as the pack asks it. */
  title: string;
  answers: string[];
  /** The program's question kind: a value question is checked against Collector Crypt's Quote, an attested one is not. */
  kind: typeof QUESTION_ATTESTED | typeof QUESTION_VALUE;
  /** For a value question, each answer's lowest insured value in micro-USDC, rising from 0; empty otherwise. */
  bounds: bigint[];
  answerOf(card: CardFacts): number;
};

const usd = (n: number) => BigInt(Math.round(n * 1_000_000));
const valueQuestion = (
  id: QuestionId,
  title: string,
  answers: string[],
  bounds: bigint[],
): SplitQuestion => ({
  id,
  title,
  answers,
  kind: QUESTION_VALUE,
  bounds,
  answerOf: (card) => valueAnswer(card.insuredValueCents, bounds),
});

/** A question's words for a pack of this price: what a split shows, even after its machine has left the pack list. */
export function questionText(id: QuestionId, packPrice: number): { title: string; answers: string[] } {
  switch (id) {
    case "tier":
      return { title: "Which tier?", answers: ["Common", "Uncommon", "Rare", "Epic"] };
    case "beat-the-pack":
      return {
        title: `Worth $${packPrice} or more?`,
        answers: [`Under $${packPrice}`, `$${packPrice} or more`],
      };
    case "grade":
      return { title: "What grade?", answers: ["PSA 10", "PSA 9", "PSA 8 or lower", "Not PSA"] };
    case "gen1":
      return { title: "Is it a Gen 1 Pokémon?", answers: ["Gen 1 Pokémon", "Anything else"] };
  }
}

export function splitQuestion(id: QuestionId, machine: Pick<Pack, "price" | "tiers">): SplitQuestion {
  const { title, answers } = questionText(id, machine.price);
  switch (id) {
    case "tier": {
      const bounds = [0n, ...machine.tiers.slice(1).map((t) => usd(t.from))];
      if (!bounds.every((b, i) => i === 0 || b > bounds[i - 1]))
        throw new Error("This machine's tiers do not rise.");
      return valueQuestion(id, title, answers, bounds);
    }
    case "beat-the-pack":
      return valueQuestion(id, title, answers, [0n, usd(machine.price)]);
    case "grade":
    case "gen1":
      return { id, title, answers, kind: QUESTION_ATTESTED, bounds: [], answerOf: ATTESTED_ANSWER[id] };
  }
}

/** The questions the server decides from the Card's metadata, and their rules. */
export const ATTESTED_ANSWER: Record<"grade" | "gen1", (card: CardFacts) => number> = {
  grade: gradeAnswer,
  // two answers: "not a Pokémon" alone is too rare on a Pokémon machine for anyone to take it
  gen1: (card) => (gen1Answer(card) === GEN1.first ? 0 : 1),
};

/** Each answer's price for a pot, from the machine's recent pulls; undefined when the question is not offered. */
export function priceQuestion(
  question: SplitQuestion,
  pulls: readonly CardFacts[],
  pot: bigint,
): bigint[] | undefined {
  // a pull the rules cannot read for this question is left out, never counted as one of its answers
  const id = question.id;
  const readablePulls = id === "grade" || id === "gen1" ? pulls.filter((card) => readable(id, card)) : pulls;
  const priced = readablePulls.map((card) => ({
    valueCents: card.insuredValueCents,
    answer: question.answerOf(card),
  }));
  const counts = question.answers.map((_, i) => priced.filter((p) => p.answer === i).length);
  if (counts.some((n) => n < MIN_PULLS_PER_ANSWER)) return undefined;
  return toCents(
    priceAnswers({
      pulls: priced,
      answers: question.answers.length,
      pot,
      floor: (pot * FLOOR_BPS) / 10_000n,
    }),
    pot,
  );
}

const CENT = 10_000n;

/** Each price to the nearest cent, so a Player pays exactly the price shown; the dearest answer keeps the total at the pot. */
function toCents(prices: bigint[], pot: bigint): bigint[] {
  const rounded = prices.map((p) => ((p + CENT / 2n) / CENT) * CENT);
  const dearest = rounded.reduce((best, p, i) => (p > (rounded[best] ?? 0n) ? i : best), 0);
  rounded[dearest] = (rounded[dearest] ?? 0n) + pot - rounded.reduce((a, b) => a + b, 0n);
  return rounded;
}

/**
 * Each answer's share of the machine's readable pulls, in whole percents that add up to 100: the largest remainders take
 * the spare percents, the earlier answer first when they are equal.
 */
export function answerOdds(question: SplitQuestion, pulls: readonly CardFacts[]): number[] {
  const id = question.id;
  const counted = id === "grade" || id === "gen1" ? pulls.filter((card) => readable(id, card)) : pulls;
  const counts = question.answers.map(
    (_, i) => counted.filter((card) => question.answerOf(card) === i).length,
  );
  const total = counts.reduce((a, b) => a + b, 0);
  if (total === 0) return counts.map(() => 0);
  const exact = counts.map((n) => (100 * n) / total);
  const odds = exact.map(Math.floor);
  const spare = 100 - odds.reduce((a, b) => a + b, 0);
  const byRemainder = exact
    .map((x, i) => ({ i, r: x - Math.floor(x) }))
    .sort((a, b) => b.r - a.r || a.i - b.i);
  for (const { i } of byRemainder.slice(0, spare)) odds[i] += 1;
  return odds;
}
