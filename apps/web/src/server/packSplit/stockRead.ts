import { type Pack, TIER_KEYS } from "@/lib/packs";
import type { VaultApi } from "../vaultApi";
import { cardFacts } from "./answers";
import { STOCK_TOLERANCE, type StockValues, stockMatchesEv } from "./pricing";
import { FACTS, type Fact, factKeys, type Tally } from "./questions";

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

/** A listing row's graded population, or null for none. */
const populationOf = (count: unknown) =>
  typeof count === "number" && Number.isFinite(count) && count >= 0 ? count : null;

const add = (tally: Tally, key: string, cents: number) => {
  const [n, sum] = tally[key] ?? [0, 0];
  tally[key] = [n + 1, sum + cents];
};
const text = (v: unknown) => (typeof v === "string" ? v : "");

/**
 * A pack's whole stock, tier by tier: each tier's count and average insured value, how many of its Cards are of each
 * franchise (what the pack's name and contents are read from), and its Cards and their value by each fact the stock
 * questions are asked on (`factKeys`: what they are cut and priced from). A listing that disagrees
 * with what the pack states (a Card outside its tier's range, a count 5% off or an expected value that does not match)
 * is not a reading: the sentence says why.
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
    const tallies = Object.fromEntries(FACTS.map((fact) => [fact, {}])) as Record<Fact, Tally>;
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
        const keys = factKeys(
          cardFacts(attributes, text(nft.description) || text(nft.name)),
          populationOf(nft.gradePopulation),
        );
        for (const fact of FACTS) add(tallies[fact], keys[fact], card);
      }
      cursor = next;
    } while (cursor);
    const outside = cents.filter((c) => !stated || c < stated.from * 100 || c >= stated.to * 100).length;
    if (outside > 0) return `${outside} ${key} Cards are outside the tier's range`;
    // Collector Crypt's listing can lag the count it states by a few Cards; the reading counts what it lists.
    const count = stated?.stock ?? 0;
    if (!stated || Math.abs(cents.length - count) > count * STOCK_TOLERANCE)
      return `${key} lists ${cents.length} Cards, the pack states ${stated?.stock}`;
    const meanCents = cents.length === 0 ? 0 : Math.round(cents.reduce((a, b) => a + b, 0) / cents.length);
    tiers.push({ n: cents.length, from: stated.from, meanCents, values: cents, categories, tallies });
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
export function listingPages(vault: VaultApi, paceMs = 1_000): StockPageRead {
  return async (code, tier, cursor) => {
    const after = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
    const path = `/api/getNfts?code=${encodeURIComponent(code)}&rarity=${tier}&limit=100${after}`;
    const res = await vault(path, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`${path} answered ${res.status}`);
    const body = (await res.json()) as { nfts?: StockPage["nfts"]; hasMore?: unknown; nextCursor?: unknown };
    const more = body.hasMore === true && typeof body.nextCursor === "string";
    if (more) await new Promise((done) => setTimeout(done, paceMs));
    return { nfts: body.nfts ?? [], ...(more ? { next: body.nextCursor as string } : {}) };
  };
}
