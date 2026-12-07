import { type Pack, TIER_KEYS } from "@/lib/packs";
import { cardFacts, POPULATION_CUTS, TYPES, typesAnswer } from "./answers";
import { type StockValues, stockMatchesEv, type Tally } from "./pricing";

/** One page of a pack's listing in one tier, and the cursor of the next when there is one. */
export type StockPage = {
  nfts: {
    insured_value?: unknown;
    rarity?: unknown;
    attributes?: { trait_type?: unknown; value?: unknown }[];
    gradePopulation?: unknown;
    name?: unknown;
    description?: unknown;
  }[];
  next?: string;
};
export type StockPageRead = (code: string, tier: string, cursor?: string) => Promise<StockPage>;

type Stated = Pick<Pack, "code" | "tiers" | "ev">;

/** The cut a population sits in: the largest of `POPULATION_CUTS` at or below it, "0" under the first, "none" for no count. */
export function populationBand(count: unknown): string {
  if (typeof count !== "number" || !Number.isFinite(count) || count < 0) return "none";
  return String(POPULATION_CUTS.findLast((cut) => cut <= count) ?? 0);
}

const add = (tally: Tally, key: string, cents: number) => {
  const [n, sum] = tally[key] ?? [0, 0];
  tally[key] = [n + 1, sum + cents];
};
const text = (v: unknown) => (typeof v === "string" ? v : "");

/**
 * A pack's whole stock, tier by tier: each tier's count and average insured value, how many of its Cards are of each
 * franchise (what the pack's name and contents are read from), and its Cards and their value by graded population and
 * by single or dual type (what "How rare is it?" and "Single or dual type?" are priced from). A listing that disagrees
 * with what the pack states (a Card outside its tier's range, a count or an expected value that does not match) is not
 * a reading: the sentence says why.
 */
export async function readPackStock(
  pack: Stated,
  page: StockPageRead,
  date: string,
): Promise<StockValues | string> {
  const tiers: StockValues["tiers"] = [];
  for (const key of TIER_KEYS) {
    const stated = pack.tiers.find((t) => t.key === key);
    const cents: number[] = [];
    const categories: Record<string, number> = {};
    const population: Tally = {};
    const types: Tally = {};
    let cursor: string | undefined;
    do {
      const { nfts, next } = await page(pack.code, key, cursor);
      for (const nft of nfts) {
        const value = Number(nft.insured_value);
        if (nft.rarity !== key || !Number.isFinite(value))
          throw new Error(`a ${key} listing holds another Card`);
        const card = Math.round(value * 100);
        cents.push(card);
        const attributes = (nft.attributes ?? []).flatMap((a) =>
          typeof a.trait_type === "string" && typeof a.value === "string"
            ? [{ trait_type: a.trait_type, value: a.value }]
            : [],
        );
        const category = attributes.find((a) => a.trait_type === "Category")?.value;
        if (category !== undefined) categories[category] = (categories[category] ?? 0) + 1;
        add(population, populationBand(nft.gradePopulation), card);
        const facts = cardFacts(attributes, text(nft.description) || text(nft.name));
        add(types, typesAnswer(facts) === TYPES.dual ? "dual" : "single", card);
      }
      cursor = next;
    } while (cursor);
    const outside = cents.filter((c) => !stated || c < stated.from * 100 || c >= stated.to * 100).length;
    if (outside > 0) return `${outside} ${key} Cards are outside the tier's range`;
    if (cents.length !== stated?.stock)
      return `${key} lists ${cents.length} Cards, the pack states ${stated?.stock}`;
    const meanCents = cents.length === 0 ? 0 : Math.round(cents.reduce((a, b) => a + b, 0) / cents.length);
    tiers.push({ n: cents.length, from: stated.from, meanCents, categories, population, types });
  }
  const stock = { date, tiers };
  const odds = TIER_KEYS.map((key) => pack.tiers.find((t) => t.key === key)?.odds ?? 0);
  if (!stockMatchesEv(odds, stock, pack.ev)) {
    const expected = odds.reduce((sum, o, i) => sum + (o * (tiers[i]?.meanCents ?? 0)) / 100, 0);
    return `odds times averages give $${expected.toFixed(2)}, the pack states $${pack.ev?.toFixed(2)}`;
  }
  return stock;
}

/** Collector Crypt's listing, 100 Cards a page, one request every `paceMs`. */
export function listingPages(api: string, paceMs = 1_000): StockPageRead {
  return async (code, tier, cursor) => {
    const after = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
    const url = `${api}/api/getNfts?code=${encodeURIComponent(code)}&rarity=${tier}&limit=100${after}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`${url} answered ${res.status}`);
    const body = (await res.json()) as { nfts?: StockPage["nfts"]; hasMore?: unknown; nextCursor?: unknown };
    await new Promise((done) => setTimeout(done, paceMs));
    const more = body.hasMore === true && typeof body.nextCursor === "string";
    return { nfts: body.nfts ?? [], ...(more ? { next: body.nextCursor as string } : {}) };
  };
}
