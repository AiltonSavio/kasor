import { categoryOf } from "@/lib/packs";
import {
  type CardFacts,
  crewOf,
  familyOf,
  POPULATION_CUTS,
  rarityAnswer,
  regionOf,
  roleOf,
  TYPES,
  typesAnswer,
} from "./answers";

/** A fact about a Card that a question is asked on, and that the stock reading tallies every Card by. */
export type Fact = "population" | "types" | "region" | "family" | "crew" | "role" | "year";
export const FACTS: readonly Fact[] = ["population", "types", "region", "family", "crew", "role", "year"];

/** A tier's Cards by one fact: for each key, how many Cards and their insured value in cents. */
export type Tally = Partial<Record<string, [n: number, cents: number]>>;

/** An Answer per key: the Card's key decides it. */
type Fixed = { kind: "fixed"; keys: readonly string[]; labels: readonly string[] };

/** Answers cut per pack from numbers on the Card (copies, a year): the cuts are part of the split's terms. */
type Cut = {
  kind: "cut";
  /** The numbers a cut may be made at, given the keys the pack's stock holds. */
  candidates(keys: readonly string[]): number[];
  /** The number a stock key stands for; null for a Card that has none. */
  valueOfKey(key: string): number | null;
  /** The Answer a Card with this number makes true under these cuts. */
  answerOf(value: number | null, cuts: readonly number[]): number;
  labels(cuts: readonly number[]): string[];
};

export type StockQuestionId = "rarity" | "types" | "region" | "family" | "crew" | "role" | "era";

/** A question priced from what a pack holds, decided by the server from the Card it pulls (`question_kind` 0). */
export type StockQuestion = {
  id: StockQuestionId;
  title: string;
  fact: Fact;
  /** The pack categories it is asked on (by the pack's code, `categoryOf`); every pack when absent. */
  packs?: readonly string[];
  answers: Fixed | Cut;
};

const copies = (n: number) => n.toLocaleString("en-US");
const RARITY_NAMES: Record<number, string[]> = {
  2: ["Common", "Rare"],
  3: ["Common", "Scarce", "Rare"],
  4: ["Common", "Uncommon", "Scarce", "Rare"],
};

/** Each Answer's name with its copies, Common (the most copies) first and Rare, which holds Cards with no count, last. */
export function rarityLabels(cuts: readonly number[]): string[] {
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

/** The year bands, oldest first: "Up to 2021", "2022 to 2024", "2025 and later". */
export function eraLabels(cuts: readonly number[]): string[] {
  const from = [undefined, ...cuts];
  return from.map((start, i) => {
    const next = cuts[i];
    if (start === undefined) return `Up to ${(next ?? 0) - 1}`;
    if (next === undefined) return `${start} and later`;
    return next - 1 === start ? `${start}` : `${start} to ${next - 1}`;
  });
}

const number = (key: string) => (key === "none" ? null : Number(key));

/** In the order a pack's screen shows them. */
export const STOCK_QUESTIONS: readonly StockQuestion[] = [
  {
    id: "rarity",
    title: "How rare is it?",
    fact: "population",
    answers: {
      kind: "cut",
      candidates: () => [...POPULATION_CUTS],
      valueOfKey: number,
      answerOf: rarityAnswer,
      labels: rarityLabels,
    },
  },
  {
    id: "types",
    title: "Single or dual type?",
    fact: "types",
    packs: ["pokemon"],
    answers: { kind: "fixed", keys: ["single", "dual"], labels: ["Single type", "Dual type"] },
  },
  {
    id: "region",
    title: "Which region?",
    fact: "region",
    packs: ["pokemon"],
    answers: {
      kind: "fixed",
      keys: ["kanto", "johto-sinnoh", "unova-paldea"],
      labels: ["Kanto: Gen 1", "Johto to Sinnoh: Gen 2 to 4, and Trainers", "Unova to Paldea: Gen 5 to 9"],
    },
  },
  {
    id: "family",
    title: "Which type family?",
    fact: "family",
    packs: ["pokemon"],
    answers: {
      kind: "fixed",
      keys: ["fire", "water", "grass", "mystic"],
      labels: [
        "Fire and Fighting: Fire, Fighting, Ground, Rock, Steel",
        "Water and Sky: Water, Ice, Flying, Electric",
        "Grass and Bug: Grass, Bug, Poison, Normal, and Trainers",
        "Mystic: Psychic, Ghost, Dark, Fairy, Dragon",
      ],
    },
  },
  {
    id: "crew",
    title: "Straw Hat or not?",
    fact: "crew",
    packs: ["onepiece"],
    answers: {
      kind: "fixed",
      keys: ["straw-hat", "other"],
      labels: ["Straw Hat: Luffy's crew of ten", "Not a Straw Hat"],
    },
  },
  {
    id: "role",
    title: "What role is the champion?",
    fact: "role",
    packs: ["riftbound"],
    answers: {
      kind: "fixed",
      keys: ["frontline", "damage", "casters"],
      labels: [
        "Frontline: Fighters and Tanks",
        "Damage: Marksmen and Assassins",
        "Casters: Mages, Supports, and every other Card",
      ],
    },
  },
  {
    id: "era",
    title: "Which era is it from?",
    fact: "year",
    packs: ["baseball", "basketball", "football"],
    answers: {
      kind: "cut",
      candidates: (keys) =>
        keys
          .flatMap((k) => (k === "none" ? [] : [Number(k)]))
          .sort((a, b) => a - b)
          .slice(1),
      valueOfKey: number,
      answerOf: (year, cuts) => (year === null ? 0 : cuts.filter((cut) => year >= cut).length),
      labels: eraLabels,
    },
  },
];

export const stockQuestion = (id: string): StockQuestion | undefined =>
  STOCK_QUESTIONS.find((q) => q.id === id);

/** Whether the question is asked on this pack: its category by code, so a Pokémon pack shown as Mixed still gets them. */
export const askedOn = (question: StockQuestion, code: string): boolean =>
  !question.packs || question.packs.includes(categoryOf(code).id);

/** The key each fact files a Card under; `population` is its graded copies at its grade, null for none. */
export function factKeys(card: CardFacts, population: number | null): Record<Fact, string> {
  return {
    population: populationBand(population),
    types: typesAnswer(card) === TYPES.dual ? "dual" : "single",
    region: regionOf(card),
    family: familyOf(card),
    crew: crewOf(card),
    role: roleOf(card),
    year: card.year === undefined ? "none" : String(card.year),
  };
}

/** The cut a population sits in: the largest of `POPULATION_CUTS` at or below it, "0" under the first, "none" for no count. */
export function populationBand(count: number | null): string {
  if (count === null) return "none";
  return String(POPULATION_CUTS.findLast((cut) => cut <= count) ?? 0);
}

/** The Answer a pulled Card makes true; `cuts` for a cut question, `population` for rarity. */
export function answerOf(
  question: StockQuestion,
  card: CardFacts,
  population: number | null,
  cuts: readonly number[] = [],
): number {
  const { answers } = question;
  const key = factKeys(card, population)[question.fact];
  if (answers.kind === "fixed") return answers.keys.indexOf(key);
  const value = question.fact === "population" ? population : answers.valueOfKey(key);
  return answers.answerOf(value, cuts);
}

/** Whether a pulled Card carries what the question is decided by: its count is read separately, its year or its name. */
export function decidableFrom(question: StockQuestion, card: CardFacts): boolean {
  if (question.fact === "population") return true;
  if (question.fact === "year") return card.year !== undefined;
  return card.name !== "" && card.category !== "";
}

export function labelsOf(question: StockQuestion, cuts: readonly number[] = []): string[] {
  return question.answers.kind === "fixed" ? [...question.answers.labels] : question.answers.labels(cuts);
}
