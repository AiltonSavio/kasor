// Which answer of a Pack Split a pulled Card makes true (ticket 77, ADR 0006). These are the published rules: a split
// records ANSWER_RULES, and anyone can run them again on the Card's metadata from Collector Crypt's feed.
import speciesList from "./pokemonSpecies.json";

export const ANSWER_RULES = "pack-split-answers-v3";

/**
 * The rules a split signed under may be decided by these ones: v3 reads every Card v2 read the same way and only adds names v2
 * waited on (a plain name with no year and number), so a v2 split is decided by v3 rather than left to its deadline.
 */
export const DECIDES_RULES: readonly string[] = ["pack-split-answers-v2", ANSWER_RULES];

/** The answers of the Grade question, in the order the split lists them. */
export const GRADE = { psa10: 0, psa9: 1, psa8OrLower: 2, notPsa: 3 } as const;
/** The answers of the Gen 1 question, in the order the split lists them. */
export const GEN1 = { first: 0, later: 1, notPokemon: 2 } as const;

/** What the rules read from a Card. */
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

/**
 * The Card's title from its full name: "2023 #080 Slowbro PSA 10 …" reads "Slowbro", and a plain name ("Mega Dragonite EX") is
 * its own title. Only the title is read, never the set after the grade: "Erika's Invitation PSA 9 Mew EN-151" is a trainer
 * from the 151 set, not Mew. A dated name of another shape is "" (the server waits).
 */
export function cardTitle(fullName: string): string {
  const name = fullName.trim();
  const titled = FULL_NAME.exec(name)?.[1];
  if (titled) return titled.trim();
  // v3: a plain name (newer Cards carry no year and number) is its own title, up to any grader in it
  if (/^\d{4} #/.test(name)) return "";
  return name.split(GRADER)[0]?.trim() ?? "";
}

export function cardFacts(attributes: readonly Attribute[], fullName = ""): CardFacts {
  const trait = (name: string) => attributes.find((a) => a.trait_type === name)?.value.trim() ?? "";
  return {
    // devnet Cards have no "Card Name" trait: their title is read from the full name
    name: trait("Card Name") || cardTitle(fullName),
    category: trait("Category"),
    gradingCompany: trait("Grading Company"),
    grade: trait("The Grade"),
    insuredValueCents: Math.round(Number(trait("Insured Value")) * 100),
  };
}

const record = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

/**
 * A Card's facts from the metadata Collector Crypt serves (an `openPack` award or a pull of its feed), the one reading for
 * both pricing and confirming. The full name is `json_name` (or the description): `name` is cut at 32 characters.
 */
export function factsOf(metadata: unknown): CardFacts {
  const m = record(metadata);
  const attributes = (Array.isArray(m?.attributes) ? m.attributes : []).filter(
    (a): a is Attribute => typeof record(a)?.trait_type === "string" && typeof record(a)?.value === "string",
  );
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  return cardFacts(attributes, text(m?.json_name) || text(m?.description));
}

/** Whether a Card has what the question is decided from: without it the server waits rather than guess. */
export function readable(question: "grade" | "gen1", card: CardFacts): boolean {
  if (question === "gen1") return card.name !== "" && card.category !== "";
  return card.gradingCompany !== "" && (card.gradingCompany.toUpperCase() !== "PSA" || card.grade !== "");
}

/**
 * PSA 10, PSA 9, PSA 8 or lower, or not PSA. The grade's last number decides: a half grade below 9 (8.5) and a PSA Card
 * with no number (Authentic) are PSA 8 or lower. Any other grader, or none, is not PSA.
 */
export function gradeAnswer(card: CardFacts): number {
  if (card.gradingCompany.toUpperCase() !== "PSA") return GRADE.notPsa;
  const number = card.grade.match(/(\d+(?:\.\d+)?)\s*$/);
  const grade = number ? Number(number[1]) : 0;
  if (grade >= 10) return GRADE.psa10;
  if (grade >= 9) return GRADE.psa9;
  return GRADE.psa8OrLower;
}

const generation: Readonly<Record<string, number>> = speciesList.species;
/** A species name followed by one of these words names a trainer item. */
const ITEM_WORDS = new Set(["doll", "bag", "phone"]);

/**
 * First-generation Pokémon, a later Pokémon, or not a Pokémon. The first species the Card name holds decides, read
 * against PokéAPI's species list: a Mega or regional form counts as its species ("Alolan Vulpix" is Gen 1), a Card naming
 * two Pokémon goes by the first, and a Card naming none (a trainer) or outside the Pokémon category is not a Pokémon.
 */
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
    // the longest name first, so "Porygon-Z" is not read as Porygon
    for (const length of [3, 2, 1]) {
      const gen = generation[words.slice(i, i + length).join("-")];
      if (gen === undefined) continue;
      // an item named after a Pokémon ("Clefairy Doll", "Eevee Bag", "Rotom Phone") is a trainer, not a Pokémon
      if (ITEM_WORDS.has(words[i + length] ?? "")) return GEN1.notPokemon;
      return gen === 1 ? GEN1.first : GEN1.later;
    }
  }
  return GEN1.notPokemon;
}

/**
 * The answer of a value question: the last range whose lower bound (micro-USDC, rising from 0) the insured value reaches,
 * the same rule the program checks against Collector Crypt's Quote.
 */
export function valueAnswer(insuredValueCents: number, bounds: readonly bigint[]): number {
  const value = BigInt(insuredValueCents) * 10_000n;
  return bounds.reduce((answer, bound, i) => (value >= bound ? i : answer), 0);
}

/**
 * The answer of a value question from Collector Crypt's Quote, exactly as `confirm_delivery` checks it: the Quote's price
 * against each bound times the machine's buyback rate.
 */
export function quotedAnswer(quotePrice: bigint, buybackBps: number, bounds: readonly bigint[]): number {
  const scaled = quotePrice * 10_000n;
  return bounds.reduce((answer, bound, i) => (scaled >= bound * BigInt(buybackBps) ? i : answer), 0);
}
