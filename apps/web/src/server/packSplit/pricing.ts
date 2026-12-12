import { createHash } from "node:crypto";
import type { Pack } from "@/lib/packs";
import { type CardFacts, GEN1, gen1Answer, gradeAnswer, readable, valueAnswer } from "./answers";
import {
  FACTS,
  labelsOf,
  type StockQuestion,
  type StockQuestionId,
  stockQuestion,
  type Tally,
} from "./questions";

export type { Tally } from "./questions";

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

/** The questions no longer offered that still decide the splits opened on them, and the ones priced from the stock. */
export type QuestionId = "tier" | "beat-the-pack" | "grade" | "gen1" | StockQuestionId;

/** Decided by the server from the Card it reads (`question_kind` 0), not by a Quote. */
export const isAttested = (id: QuestionId): boolean => id === "grade" || id === "gen1" || !!stockQuestion(id);
/**
 * A cut question tries 3 cuts, then 2, then 1, and keeps the first whose most and least likely Answers are within this
 * many points of chance; when none is, the one with the closest chances. Uneven questions are still offered.
 */
export const SPREAD_LIMIT = 10;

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
  /** For a question priced from pulls: the answer a pulled Card makes true. */
  answerOf?: (card: CardFacts) => number;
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

export function questionText(
  id: QuestionId,
  packPrice: number,
  cuts: readonly number[] = [],
): { title: string; answers: string[] } {
  const stocked = stockQuestion(id);
  if (stocked) return { title: stocked.title, answers: labelsOf(stocked, cuts) };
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
    default:
      throw new Error(`no text for ${id}`);
  }
}

export function splitQuestion(
  id: QuestionId,
  machine: Pick<Pack, "price" | "tiers">,
  cuts: readonly number[] = [],
): SplitQuestion {
  const { title, answers } = questionText(id, machine.price, cuts);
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
    default:
      return { id, title, answers, kind: QUESTION_ATTESTED, bounds: [] };
  }
}

/** The answer a pulled Card makes true, read from its facts alone. */
export const ATTESTED_ANSWER: Record<"grade" | "gen1", (card: CardFacts) => number> = {
  grade: gradeAnswer,
  gen1: (card) => (gen1Answer(card) === GEN1.first ? 0 : 1),
};

export function priceQuestion(
  question: SplitQuestion,
  pulls: readonly CardFacts[],
  pot: bigint,
): bigint[] | undefined {
  const { id, answerOf } = question;
  if (!answerOf) return undefined;
  const readablePulls = id === "grade" || id === "gen1" ? pulls.filter((card) => readable(id, card)) : pulls;
  const priced = readablePulls.map((card) => ({
    valueCents: card.insuredValueCents,
    answer: answerOf(card),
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
  const { id, answerOf } = question;
  const counted = id === "grade" || id === "gen1" ? pulls.filter((card) => readable(id, card)) : pulls;
  return wholePercents(
    question.answers.map((_, i) => counted.filter((card) => answerOf?.(card) === i).length),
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
    /** Insured cents per Card, in readings taken since token comparisons began. */
    values?: number[];
    /** How many of the tier's Cards carry each value of Collector Crypt's "Category" attribute. */
    categories?: Partial<Record<string, number>>;
    /** By each fact the stock questions are asked on (`factKeys`): what they are cut and priced from. */
    tallies?: Partial<Record<(typeof FACTS)[number], Tally>>;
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
export type Offered = {
  prices: bigint[];
  odds: number[];
  snapshot: string;
  /** "How rare is it?": the pack's cuts, in graded copies, rising. */
  cuts?: number[];
};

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
  const stocked = stockQuestion(id);
  if (stocked) return sources.stock && fromStock(stocked, machine, pot, sources.stock);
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
        read !== undefined &&
        read.from === t.from &&
        Math.abs((t.stock ?? 0) - read.n) <= read.n * STOCK_TOLERANCE
      );
    }) &&
    stockMatchesEv(
      tiers.map((t) => t.odds),
      stock,
      ev,
    )
  );
}

/** Whether the reading tallies every tier's Cards by population and by type: one taken before ADR 0013 does not. */
export function stockIsTallied(stock: StockValues): boolean {
  return stock.tiers.every((t) => FACTS.every((fact) => t.tallies?.[fact] !== undefined));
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

/** A tier's tally, and the share of pulls each Card it holds comes out in. */
type TierTally = { perCard: number; tally: Tally };

/** Each tier's tally of the fact, when the reading describes the pack and tallies every tier that can come out. */
function tallied(
  machine: Pick<Pack, "tiers" | "ev">,
  stock: StockValues,
  fact: StockQuestion["fact"],
): TierTally[] | undefined {
  if (!stockIsCurrent(machine, stock)) return undefined;
  const tiers = machine.tiers.map((t, i) => {
    const read = stock.tiers[i];
    const tally = read?.tallies?.[fact];
    if (!read || !tally) return undefined;
    const counted = Object.values(tally).reduce((sum, v) => sum + (v?.[0] ?? 0), 0);
    if (counted !== read.n || (t.odds > 0 && read.n === 0)) return undefined;
    return { perCard: read.n === 0 ? 0 : t.odds / read.n, tally };
  });
  return tiers.every((t) => t !== undefined) ? tiers : undefined;
}

type ByAnswer = { chances: number[]; values: number[] };

/** Each Answer's chance (a share of pulls) and expected insured value in cents, summed over the tallied Cards. */
function byAnswer(tiers: TierTally[], answers: number, answerOf: (key: string) => number): ByAnswer {
  const chances = Array.from({ length: answers }, () => 0);
  const values = Array.from({ length: answers }, () => 0);
  for (const { perCard, tally } of tiers) {
    for (const [key, v] of Object.entries(tally)) {
      const answer = answerOf(key);
      if (answer < 0 || answer >= answers) continue;
      chances[answer] = (chances[answer] ?? 0) + perCard * (v?.[0] ?? 0);
      values[answer] = (values[answer] ?? 0) + perCard * (v?.[1] ?? 0);
    }
  }
  return { chances, values };
}

const spreadOf = (chances: readonly number[]) => 100 * (Math.max(...chances) - Math.min(...chances));

/** Every rising choice of `k` items of `list`. */
function* choose<T>(list: readonly T[], k: number, from = 0): Generator<T[]> {
  if (k === 0) {
    yield [];
    return;
  }
  for (let i = from; i <= list.length - k; i++) {
    for (const rest of choose(list, k - 1, i + 1)) yield [list[i] as T, ...rest];
  }
}

/**
 * The cuts of a cut question on this pack: 3, 2 or 1 of its candidates, every Answer with some chance; the first count
 * whose closest cuts come within `SPREAD_LIMIT`, else the closest of any count; the first such cuts on a tie.
 */
function cutsFor(question: StockQuestion, tiers: TierTally[]): number[] | undefined {
  const { answers } = question;
  if (answers.kind !== "cut") return undefined;
  const candidates = answers.candidates([...new Set(tiers.flatMap((t) => Object.keys(t.tally)))]);
  let closest: { cuts: number[]; spread: number } | undefined;
  for (const count of [3, 2, 1]) {
    let best: { cuts: number[]; spread: number } | undefined;
    for (const cuts of choose(candidates, count)) {
      const { chances } = byAnswer(tiers, count + 1, (key) =>
        answers.answerOf(answers.valueOfKey(key), cuts),
      );
      if (chances.some((c) => c <= 0)) continue;
      const spread = spreadOf(chances);
      if (!best || spread < best.spread) best = { cuts, spread };
    }
    if (best && best.spread <= SPREAD_LIMIT) return best.cuts;
    if (best && (!closest || best.spread < closest.spread)) closest = best;
  }
  return closest?.cuts;
}

/** The cuts a cut question takes on this pack, or undefined when the stock cannot price it. */
export function cutsOn(
  question: StockQuestion,
  machine: Pick<Pack, "tiers" | "ev">,
  stock: StockValues,
): number[] | undefined {
  const tiers = tallied(machine, stock, question.fact);
  return tiers && cutsFor(question, tiers);
}

/**
 * A stock question on this pack: an Answer's chance is the sum over tiers of the tier's stated odds times its share of
 * Cards making the Answer true, its price the same over their insured value, scaled to the pack price. Offered when
 * every Answer has some chance, however uneven.
 */
function fromStock(
  question: StockQuestion,
  machine: Pick<Pack, "tiers" | "ev">,
  pot: bigint,
  stock: StockValues,
): Offered | undefined {
  const tiers = tallied(machine, stock, question.fact);
  if (!tiers) return undefined;
  const { answers } = question;
  const cuts = answers.kind === "cut" ? cutsFor(question, tiers) : undefined;
  if (answers.kind === "cut" && !cuts) return undefined;
  const seats =
    answers.kind === "cut"
      ? byAnswer(tiers, (cuts ?? []).length + 1, (key) =>
          answers.answerOf(answers.valueOfKey(key), cuts ?? []),
        )
      : byAnswer(tiers, answers.keys.length, (key) => answers.keys.indexOf(key));
  if (seats.chances.some((c) => c <= 0)) return undefined;
  const read = stock.tiers
    .map((t) => `${t.n}:${t.from}:${JSON.stringify(t.tallies?.[question.fact])}`)
    .join(",");
  const snapshot = createHash("sha256")
    .update(`${question.id}|${stock.date}|${read}|${cuts ? `cuts=${cuts.join(",")}` : ""}`)
    .digest("hex")
    .slice(0, 32);
  const weights = seats.values.map((v) => BigInt(Math.round(v * 1_000_000)));
  return {
    prices: toCents(shareOut(weights, pot, (pot * FLOOR_BPS) / 10_000n), pot),
    odds: wholePercents(seats.chances.map((c) => Math.round(c * 1_000_000))),
    snapshot,
    ...(cuts ? { cuts } : {}),
  };
}
