import { createHash } from "node:crypto";
import type { Pack } from "@/lib/packs";
import { type CardFacts, GEN1, gen1Answer, gradeAnswer, readable, valueAnswer } from "./answers";

export type PricedPull = { valueCents: number; answer: number };

export function priceAnswers(input: {
  pulls: readonly PricedPull[];
  answers: number;
  pot: bigint;
  floor: bigint;
}): bigint[] {
  const { answers, pot, floor } = input;
  const totals = Array.from({ length: answers }, () => 0n);
  for (const pull of input.pulls) {
    if (pull.answer >= 0 && pull.answer < answers) totals[pull.answer] += BigInt(Math.round(pull.valueCents));
  }
  if (totals.every((t) => t === 0n)) throw new Error("No pulls to price this question from.");
  return shareOut(totals, pot, floor);
}

/** The pot shared by each answer's weight, no answer under the floor, adding up to the pot exactly. */
function shareOut(totals: readonly bigint[], pot: bigint, floor: bigint): bigint[] {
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

export type QuestionId = "tier" | "beat-the-pack" | "grade" | "gen1";

export const QUESTION_ATTESTED = 0;
export const QUESTION_VALUE = 1;
export const MIN_PULLS_PER_ANSWER = 3;
export const FLOOR_BPS = 100n;

export type SplitQuestion = {
  id: QuestionId;
  title: string;
  answers: string[];
  kind: typeof QUESTION_ATTESTED | typeof QUESTION_VALUE;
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

export const ATTESTED_ANSWER: Record<"grade" | "gen1", (card: CardFacts) => number> = {
  grade: gradeAnswer,
  gen1: (card) => (gen1Answer(card) === GEN1.first ? 0 : 1),
};

export function priceQuestion(
  question: SplitQuestion,
  pulls: readonly CardFacts[],
  pot: bigint,
): bigint[] | undefined {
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

function toCents(prices: bigint[], pot: bigint): bigint[] {
  const rounded = prices.map((p) => ((p + CENT / 2n) / CENT) * CENT);
  const dearest = rounded.reduce((best, p, i) => (p > (rounded[best] ?? 0n) ? i : best), 0);
  rounded[dearest] = (rounded[dearest] ?? 0n) + pot - rounded.reduce((a, b) => a + b, 0n);
  return rounded;
}

export function answerOdds(question: SplitQuestion, pulls: readonly CardFacts[]): number[] {
  const id = question.id;
  const counted = id === "grade" || id === "gen1" ? pulls.filter((card) => readable(id, card)) : pulls;
  return wholePercents(
    question.answers.map((_, i) => counted.filter((card) => question.answerOf(card) === i).length),
  );
}

function wholePercents(counts: readonly number[]): number[] {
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

/** A pack's whole stock as read on `date`: per tier, how many Cards it held, where its range started and their average insured value. */
export type StockValues = {
  date: string;
  tiers: {
    n: number;
    from: number;
    meanCents: number;
    /** How many of the tier's Cards carry each value of Collector Crypt's "Category" attribute. */
    categories?: Partial<Record<string, number>>;
  }[];
};

/** The later of two readings of one pack, the first on a tie; either may be missing. */
export function newerReading(
  a: StockValues | undefined,
  b: StockValues | undefined,
): StockValues | undefined {
  return a && (!b || a.date >= b.date) ? a : b;
}
export type PullHistory = { cards: CardFacts[]; snapshot: string };
export type Offered = { prices: bigint[]; odds: number[]; snapshot: string };

export const EV_TOLERANCE = 0.02;
export const STOCK_TOLERANCE = 0.05;

/** Whether a pack's stated odds times its stock's tier averages still add up to the expected value it states. */
export function stockMatchesEv(odds: readonly number[], stock: StockValues, ev: number | undefined): boolean {
  if (ev === undefined || ev <= 0 || stock.tiers.length !== odds.length) return false;
  const expected = odds.reduce((sum, o, i) => sum + (o * (stock.tiers[i]?.meanCents ?? 0)) / 100, 0);
  return Math.abs(expected - ev) <= ev * EV_TOLERANCE;
}

/** A question's prices on a pack, or undefined when it is not offered there (ADR 0006: tier from stock, the rest from pulls). */
export function offeredQuestion(
  id: QuestionId,
  machine: Pick<Pack, "price" | "tiers" | "ev">,
  pot: bigint,
  sources: { pulls?: PullHistory | undefined; stock?: StockValues | undefined },
): Offered | undefined {
  if (id === "tier") return sources.stock && tierFromStock(machine, pot, sources.stock);
  if (!sources.pulls) return undefined;
  const question = splitQuestion(id, machine);
  const prices = priceQuestion(question, sources.pulls.cards, pot);
  return (
    prices && { prices, odds: answerOdds(question, sources.pulls.cards), snapshot: sources.pulls.snapshot }
  );
}

/**
 * Whether a stock reading still describes the pack: every tier's range starts where it did (those edges decide the
 * split), no tier's count has moved 5% (so no tier's average has moved far), and the total still matches the stated
 * expected value.
 */
export function stockIsCurrent(machine: Pick<Pack, "tiers" | "ev">, stock: StockValues): boolean {
  const { tiers, ev } = machine;
  return (
    stock.tiers.length === tiers.length &&
    tiers.every((t, i) => {
      const read = stock.tiers[i];
      return (
        read !== undefined && read.from === t.from && Math.abs(t.stock - read.n) <= read.n * STOCK_TOLERANCE
      );
    }) &&
    stockMatchesEv(
      tiers.map((t) => t.odds),
      stock,
      ev,
    )
  );
}

function tierFromStock(
  machine: Pick<Pack, "tiers" | "ev">,
  pot: bigint,
  stock: StockValues,
): Offered | undefined {
  const { tiers } = machine;
  if (!stockIsCurrent(machine, stock)) return undefined;
  if (tiers.some((t, i) => t.odds <= 0 || (stock.tiers[i]?.n ?? 0) <= 0)) return undefined;
  const millionths = tiers.map((t) => Math.round(t.odds * 1_000_000));
  const weights = tiers.map((_, i) => BigInt(millionths[i] ?? 0) * BigInt(stock.tiers[i]?.meanCents ?? 0));
  const read = stock.tiers.map((t) => `${t.n}:${t.from}:${t.meanCents}`).join(",");
  const snapshot = createHash("sha256")
    .update(`stock|${stock.date}|${read}|${millionths.join(",")}`)
    .digest("hex")
    .slice(0, 32);
  return {
    prices: toCents(shareOut(weights, pot, (pot * FLOOR_BPS) / 10_000n), pot),
    odds: wholePercents(millionths),
    snapshot,
  };
}
