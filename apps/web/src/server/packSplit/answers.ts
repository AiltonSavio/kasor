import speciesList from "./pokemonSpecies.json";

export const ANSWER_RULES = "pack-split-answers-v3";

export const DECIDES_RULES: readonly string[] = ["pack-split-answers-v2", ANSWER_RULES];

export const GRADE = { psa10: 0, psa9: 1, psa8OrLower: 2, notPsa: 3 } as const;
export const GEN1 = { first: 0, later: 1, notPokemon: 2 } as const;

export type CardFacts = {
  name: string;
  category: string;
  gradingCompany: string;
  grade: string;
  insuredValueCents: number;
};

type Attribute = { trait_type: string; value: string };

/** Collector Crypt's full names read "<year> #<number> <title> <grader> <grade> <set>". */
const FULL_NAME = /^\d{4} #\S+ (.+?) (?:PSA|CGC|BGS|SGC|TAG|ACE|HGA|CSG)\b/;
const GRADER = /\s(?:PSA|CGC|BGS|SGC|TAG|ACE|HGA|CSG)\b/;

export function cardTitle(fullName: string): string {
  const name = fullName.trim();
  const titled = FULL_NAME.exec(name)?.[1];
  if (titled) return titled.trim();
  if (/^\d{4} #/.test(name)) return "";
  return name.split(GRADER)[0]?.trim() ?? "";
}

export function cardFacts(attributes: readonly Attribute[], fullName = ""): CardFacts {
  const trait = (name: string) => attributes.find((a) => a.trait_type === name)?.value.trim() ?? "";
  return {
    name: trait("Card Name") || cardTitle(fullName),
    category: trait("Category"),
    gradingCompany: trait("Grading Company"),
    grade: trait("The Grade"),
    insuredValueCents: Math.round(Number(trait("Insured Value")) * 100),
  };
}

const record = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

export function factsOf(metadata: unknown): CardFacts {
  const m = record(metadata);
  const attributes = (Array.isArray(m?.attributes) ? m.attributes : []).filter(
    (a): a is Attribute => typeof record(a)?.trait_type === "string" && typeof record(a)?.value === "string",
  );
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  return cardFacts(attributes, text(m?.json_name) || text(m?.description));
}

export function readable(question: "grade" | "gen1", card: CardFacts): boolean {
  if (question === "gen1") return card.name !== "" && card.category !== "";
  return card.gradingCompany !== "" && (card.gradingCompany.toUpperCase() !== "PSA" || card.grade !== "");
}

export function gradeAnswer(card: CardFacts): number {
  if (card.gradingCompany.toUpperCase() !== "PSA") return GRADE.notPsa;
  const number = card.grade.match(/(\d+(?:\.\d+)?)\s*$/);
  const grade = number ? Number(number[1]) : 0;
  if (grade >= 10) return GRADE.psa10;
  if (grade >= 9) return GRADE.psa9;
  return GRADE.psa8OrLower;
}

const generation: Readonly<Record<string, number>> = speciesList.species;
const ITEM_WORDS = new Set(["doll", "bag", "phone"]);

export function gen1Answer(card: CardFacts): number {
  if (card.category.toLowerCase() !== "pokemon") return GEN1.notPokemon;
  const words = card.name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/♀/g, " f")
    .replace(/♂/g, " m")
    .toLowerCase()
    .replace(/['’]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    for (const length of [3, 2, 1]) {
      const gen = generation[words.slice(i, i + length).join("-")];
      if (gen === undefined) continue;
      if (ITEM_WORDS.has(words[i + length] ?? "")) return GEN1.notPokemon;
      return gen === 1 ? GEN1.first : GEN1.later;
    }
  }
  return GEN1.notPokemon;
}

export function valueAnswer(insuredValueCents: number, bounds: readonly bigint[]): number {
  const value = BigInt(insuredValueCents) * 10_000n;
  return bounds.reduce((answer, bound, i) => (value >= bound ? i : answer), 0);
}

export function quotedAnswer(quotePrice: bigint, buybackBps: number, bounds: readonly bigint[]): number {
  const scaled = quotePrice * 10_000n;
  return bounds.reduce((answer, bound, i) => (scaled >= bound * BigInt(buybackBps) ? i : answer), 0);
}
