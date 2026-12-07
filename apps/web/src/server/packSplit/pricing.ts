import { createHash } from "node:crypto";
import type { Pack } from "@/lib/packs";
import {
  type CardFacts,
  GEN1,
  gen1Answer,
  gradeAnswer,
  POPULATION_CUTS,
  readable,
  typesAnswer,
  valueAnswer,
} from "./answers";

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

export type QuestionId = "tier" | "beat-the-pack" | "grade" | "gen1" | "rarity" | "types";

/** Decided by the server from the Card it reads (`question_kind` 0), not by a Quote. */
export const ATTESTED_QUESTIONS: readonly QuestionId[] = ["grade", "gen1", "rarity", "types"];
/** A question whose most and least likely Answers are further apart than this, in points of chance, is not offered. */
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

const copies = (n: number) => n.toLocaleString("en-US");
const RARITY_NAMES: Record<number, string[]> = {
  2: ["Common", "Rare"],
  3: ["Common", "Scarce", "Rare"],
  4: ["Common", "Uncommon", "Scarce", "Rare"],
};

/** Each Answer's name with its copies, Common (the most copies) first and Rare, which holds Cards with no count, last. */
export function rarityAnswers(cuts: readonly number[]): string[] {
  const names = RARITY_NAMES[cuts.length + 1] ?? [];
  const high = [...cuts].reverse();
  return names.map((name, i) => {
    const from = high[i];
    const below = high[i - 1];
    if (from === undefined) {
      const first = cuts[0] ?? 0;
      return first <= 1 ? `${name}: no count` : `${name}: under ${copies(first)} copies or no count`;
    }
    if (below === undefined) return `${name}: ${copies(from)}+ copies`;
    return `${name}: ${copies(from)} to ${copies(below - 1)} copies`;
  });
}

export function questionText(
  id: QuestionId,
  packPrice: number,
  cuts: readonly number[] = [],
): { title: string; answers: string[] } {
  switch (id) {
    case "rarity":
      return { title: "How rare is it?", answers: rarityAnswers(cuts) };
    case "types":
      return { title: "Single or dual type?", answers: ["Single type", "Dual type"] };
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
    case "types":
      return { id, title, answers, kind: QUESTION_ATTESTED, bounds: [], answerOf: ATTESTED_ANSWER[id] };
    case "rarity":
      return { id, title, answers, kind: QUESTION_ATTESTED, bounds: [] };
  }
}

/** The answer a pulled Card makes true, read from its facts alone. */
export const ATTESTED_ANSWER: Record<"grade" | "gen1" | "types", (card: CardFacts) => number> = {
  grade: gradeAnswer,
  gen1: (card) => (gen1Answer(card) === GEN1.first ? 0 : 1),
  types: typesAnswer,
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

/** A tier's Cards by some fact of theirs: for each value, how many Cards and their insured value in cents. */
export type Tally = Partial<Record<string, [n: number, cents: number]>>;

/** A pack's whole stock as read on `date`: per tier, how many Cards it held, where its range started and their average insured value. */
export type StockValues = {
  date: string;
  tiers: {
    n: number;
    from: number;
    meanCents: number;
    /** How many of the tier's Cards carry each value of Collector Crypt's "Category" attribute. */
    categories?: Partial<Record<string, number>>;
    /** By graded population, keyed by the cut at or below it (`populationBand`): what "How rare is it?" is cut and priced from. */
    population?: Tally;
    /** By "single" or "dual" type (`typesAnswer`). */
    types?: Tally;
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
  if (id === "rarity") return sources.stock && rarityFromStock(machine, pot, sources.stock);
  if (id === "types") return sources.stock && typesFromStock(machine, pot, sources.stock);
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

/** Whether the reading tallies every tier's Cards by population and by type: one taken before ADR 0013 does not. */
export function stockIsTallied(stock: StockValues): boolean {
  return stock.tiers.every((t) => t.population !== undefined && t.types !== undefined);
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

/**
 * Each tier's share of pulls per Card it holds, when the reading describes the pack and holds the tally for every tier
 * that can come out; what a question priced from the stock weighs each tallied Card by.
 */
function tallied(
  machine: Pick<Pack, "tiers" | "ev">,
  stock: StockValues,
  fact: "population" | "types",
): TierTally[] | undefined {
  if (!stockIsCurrent(machine, stock)) return undefined;
  const tiers = machine.tiers.map((t, i) => {
    const read = stock.tiers[i];
    const tally = read?.[fact];
    if (!read || !tally) return undefined;
    const counted = Object.values(tally).reduce((sum, v) => sum + (v?.[0] ?? 0), 0);
    if (counted !== read.n || (t.odds > 0 && read.n === 0)) return undefined;
    return { perCard: read.n === 0 ? 0 : t.odds / read.n, tally };
  });
  return tiers.every((t) => t !== undefined) ? tiers : undefined;
}

/** Each answer's chance (a share of pulls) and expected insured value in cents, summed over the tallied Cards. */
function byAnswer(
  tiers: { perCard: number; tally: Tally }[],
  answers: number,
  answerOf: (key: string) => number,
) {
  const chances = Array.from({ length: answers }, () => 0);
  const values = Array.from({ length: answers }, () => 0);
  for (const { perCard, tally } of tiers) {
    for (const [key, v] of Object.entries(tally)) {
      const answer = answerOf(key);
      chances[answer] = (chances[answer] ?? 0) + perCard * (v?.[0] ?? 0);
      values[answer] = (values[answer] ?? 0) + perCard * (v?.[1] ?? 0);
    }
  }
  return { chances, values };
}

const spreadOf = (chances: readonly number[]) => 100 * (Math.max(...chances) - Math.min(...chances));

function stockOffer(
  stock: StockValues,
  fact: "population" | "types",
  pot: bigint,
  answers: { chances: number[]; values: number[] },
  terms: string,
): Offered {
  const read = stock.tiers.map((t) => `${t.n}:${t.from}:${JSON.stringify(t[fact])}`).join(",");
  const snapshot = createHash("sha256")
    .update(`${fact}|${stock.date}|${read}|${terms}`)
    .digest("hex")
    .slice(0, 32);
  const weights = answers.values.map((v) => BigInt(Math.round(v * 1_000_000)));
  return {
    prices: toCents(shareOut(weights, pot, (pot * FLOOR_BPS) / 10_000n), pot),
    odds: wholePercents(answers.chances.map((c) => Math.round(c * 1_000_000))),
    snapshot,
  };
}

/** The Answer a population band makes true under these cuts: Rare, the last, for "none". */
const bandAnswer = (cuts: readonly number[]) => (key: string) =>
  key === "none" ? cuts.length : cuts.length - cuts.filter((cut) => Number(key) >= cut).length;

/**
 * "How rare is it?" on this pack: the 3 cuts from `POPULATION_CUTS` that give the four Answers the closest chances, or 2,
 * or 1, the most Answers whose chances are within `SPREAD_LIMIT` points of each other; the first such cuts on a tie.
 */
export function rarityCuts(machine: Pick<Pack, "tiers" | "ev">, stock: StockValues): number[] | undefined {
  const tiers = tallied(machine, stock, "population");
  return tiers && cutsFor(tiers);
}

function cutsFor(tiers: TierTally[]): number[] | undefined {
  for (const count of [3, 2, 1]) {
    let best: { cuts: number[]; spread: number } | undefined;
    for (const indexes of choose(POPULATION_CUTS.length, count)) {
      const cuts = indexes.map((i) => POPULATION_CUTS[i] ?? 0);
      const spread = spreadOf(byAnswer(tiers, count + 1, bandAnswer(cuts)).chances);
      if (!best || spread < best.spread) best = { cuts, spread };
    }
    if (best && best.spread <= SPREAD_LIMIT) return best.cuts;
  }
  return undefined;
}

/** Every rising choice of `k` indexes below `n`. */
function* choose(n: number, k: number, from = 0): Generator<number[]> {
  if (k === 0) {
    yield [];
    return;
  }
  for (let i = from; i <= n - k; i++) for (const rest of choose(n, k - 1, i + 1)) yield [i, ...rest];
}

function rarityFromStock(
  machine: Pick<Pack, "tiers" | "ev">,
  pot: bigint,
  stock: StockValues,
): Offered | undefined {
  const tiers = tallied(machine, stock, "population");
  const cuts = tiers && cutsFor(tiers);
  if (!tiers || !cuts) return undefined;
  const answers = byAnswer(tiers, cuts.length + 1, bandAnswer(cuts));
  return { ...stockOffer(stock, "population", pot, answers, `cuts=${cuts.join(",")}`), cuts };
}

function typesFromStock(
  machine: Pick<Pack, "tiers" | "ev">,
  pot: bigint,
  stock: StockValues,
): Offered | undefined {
  const tiers = tallied(machine, stock, "types");
  if (!tiers) return undefined;
  const answers = byAnswer(tiers, 2, (key) => (key === "dual" ? 1 : 0));
  if (spreadOf(answers.chances) > SPREAD_LIMIT) return undefined;
  return stockOffer(stock, "types", pot, answers, "single,dual");
}
