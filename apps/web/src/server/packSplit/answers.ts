import speciesList from "./pokemonSpecies.json";
import typeList from "./pokemonTypes.json";
import championList from "./riftboundChampions.json";

export const ANSWER_RULES = "pack-split-answers-v4";

export const DECIDES_RULES: readonly string[] = [
  "pack-split-answers-v2",
  "pack-split-answers-v3",
  ANSWER_RULES,
];

export const GRADE = { psa10: 0, psa9: 1, psa8OrLower: 2, notPsa: 3 } as const;
export const GEN1 = { first: 0, later: 1, notPokemon: 2 } as const;
/** With four Answers; fewer drop Uncommon, then Scarce, and Rare is always the last. */
export const RARITY = { common: 0, uncommon: 1, scarce: 2, rare: 3 } as const;
export const TYPES = { single: 0, dual: 1 } as const;

/** The only numbers a pack's rarity bands may be cut at, in graded copies. */
export const POPULATION_CUTS: readonly number[] = [
  1, 2, 3, 4, 5, 6, 8, 10, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200, 250, 300, 400, 500, 750, 1_000, 1_500,
  2_000, 3_000, 5_000, 7_500, 10_000, 20_000,
];

export type CardFacts = {
  name: string;
  category: string;
  gradingCompany: string;
  grade: string;
  insuredValueCents: number;
  /** The Card's year: its Year trait, or the year its full name starts with. */
  year?: number;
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

function yearOf(text: string): { year?: number } {
  const year = /^\s*(\d{4})\b/.exec(text)?.[1];
  return year ? { year: Number(year) } : {};
}

export function cardFacts(attributes: readonly Attribute[], fullName = ""): CardFacts {
  const trait = (name: string) => attributes.find((a) => a.trait_type === name)?.value.trim() ?? "";
  return {
    name: trait("Card Name") || cardTitle(fullName),
    category: trait("Category"),
    gradingCompany: trait("Grading Company"),
    grade: trait("The Grade"),
    insuredValueCents: Math.round(Number(trait("Insured Value")) * 100),
    ...yearOf(trait("Year") || fullName),
  };
}

const asRecord = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

export function factsOf(metadata: unknown): CardFacts {
  const m = asRecord(metadata);
  const attributes = (Array.isArray(m?.attributes) ? m.attributes : []).filter(
    (a): a is Attribute =>
      typeof asRecord(a)?.trait_type === "string" && typeof asRecord(a)?.value === "string",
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
const types: Readonly<Record<string, readonly string[]>> = typeList.types;
const ITEM_WORDS = new Set(["doll", "bag", "phone"]);

export function speciesWords(value: string) {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/♀/g, " f")
    .replace(/♂/g, " m")
    .toLowerCase()
    .replace(/['’]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** The first Pokémon species a Pokémon Card names, as PokéAPI names it; undefined for a trainer, an item or another game. */
export function speciesOf(card: Pick<CardFacts, "name" | "category">): string | undefined {
  if (card.category.toLowerCase() !== "pokemon") return undefined;
  const words = speciesWords(card.name);
  for (let i = 0; i < words.length; i++) {
    for (const length of [3, 2, 1]) {
      const species = words.slice(i, i + length).join("-");
      if (generation[species] === undefined) continue;
      return ITEM_WORDS.has(words[i + length] ?? "") ? undefined : species;
    }
  }
  return undefined;
}

export function gen1Answer(card: CardFacts): number {
  const species = speciesOf(card);
  if (species === undefined) return GEN1.notPokemon;
  return generation[species] === 1 ? GEN1.first : GEN1.later;
}

export type Region = "kanto" | "johto-sinnoh" | "unova-paldea";

/** Generation 1, 2 to 4, or 5 to 9; a trainer, an item or another game counts with Johto to Sinnoh. */
export function regionOf(card: CardFacts): Region {
  const gen = generation[speciesOf(card) ?? ""];
  if (gen === 1) return "kanto";
  return gen !== undefined && gen >= 5 ? "unova-paldea" : "johto-sinnoh";
}

export type Family = "fire" | "water" | "grass" | "mystic";

const FAMILY_OF_TYPE: Readonly<Record<string, Family>> = {
  fire: "fire",
  fighting: "fire",
  ground: "fire",
  rock: "fire",
  steel: "fire",
  water: "water",
  ice: "water",
  flying: "water",
  electric: "water",
  grass: "grass",
  bug: "grass",
  poison: "grass",
  normal: "grass",
  psychic: "mystic",
  ghost: "mystic",
  dark: "mystic",
  fairy: "mystic",
  dragon: "mystic",
};

/** The family of the species' first type; a trainer, an item or another game counts with Grass and Bug, beside Normal. */
export function familyOf(card: CardFacts): Family {
  return FAMILY_OF_TYPE[types[speciesOf(card) ?? ""]?.[0] ?? ""] ?? "grass";
}

/**
 * The ten Straw Hat Pirates (Wikidata P463 "Straw Hat Pirates"), by the words their names are written with, and
 * Usopp's alias Sogeking.
 */
const STRAW_HATS = new Set([
  "luffy",
  "zoro",
  "nami",
  "usopp",
  "sogeking",
  "sanji",
  "chopper",
  "robin",
  "franky",
  "brook",
  "jinbe",
  "jinbei",
  "jimbei",
]);

/** A One Piece Card naming a Straw Hat; every other character, a DON!! card, an event card or another game is "other". */
export function crewOf(card: CardFacts): "straw-hat" | "other" {
  if (card.category.toLowerCase() !== "one piece") return "other";
  const words = card.name.toLowerCase().split(/[^a-z]+/);
  return words.some((w) => STRAW_HATS.has(w)) ? "straw-hat" : "other";
}

export type Role = "frontline" | "damage" | "casters";

const ROLE_OF_TAG: Readonly<Record<string, Role>> = {
  Fighter: "frontline",
  Tank: "frontline",
  Marksman: "damage",
  Assassin: "damage",
  Mage: "casters",
  Support: "casters",
};
const squash = (name: string) => name.toLowerCase().replace(/[^a-z]/g, "");
const championTag: ReadonlyMap<string, string> = new Map(
  Object.entries(championList.champions).map(([name, tag]) => [squash(name), tag]),
);

/** The champion before " - " and its first League tag; a rune, a spell, a battlefield or gear counts with the casters. */
export function roleOf(card: CardFacts): Role {
  const champion = squash(card.name.split(" - ")[0] ?? "");
  return ROLE_OF_TAG[championTag.get(champion) ?? ""] ?? "casters";
}

/** Dual when the species' default form has two types; a trainer, an item or another game counts as single. */
export function typesAnswer(card: CardFacts): number {
  const species = speciesOf(card);
  return species !== undefined && (types[species]?.length ?? 0) > 1 ? TYPES.dual : TYPES.single;
}

/** The Answer a Card with this many graded copies at its grade makes true: Rare (the last) below the first cut or with no count. */
export function rarityAnswer(population: number | null, cuts: readonly number[]): number {
  const reached = population === null ? 0 : cuts.filter((cut) => population >= cut).length;
  return cuts.length - reached;
}

/** The graded copies at the Card's grade in Collector Crypt's record of it (`/cards/publicNft/<mint>`), or null. */
export function populationOf(record: unknown): number | null {
  const count = asRecord(asRecord(record)?.population)?.gradePopulation;
  return typeof count === "number" && Number.isFinite(count) && count >= 0 ? count : null;
}

export function valueAnswer(insuredValueCents: number, bounds: readonly bigint[]): number {
  const value = BigInt(insuredValueCents) * 10_000n;
  return bounds.reduce((answer, bound, i) => (value >= bound ? i : answer), 0);
}

export function quotedAnswer(quotePrice: bigint, buybackBps: number, bounds: readonly bigint[]): number {
  const scaled = quotePrice * 10_000n;
  return bounds.reduce((answer, bound, i) => (scaled >= bound * BigInt(buybackBps) ? i : answer), 0);
}
