import { type Pack, TIER_KEYS } from "@/lib/packs";
import { type StockValues, stockMatchesEv } from "./pricing";

/** One page of a pack's listing in one tier, and the cursor of the next when there is one. */
export type StockPage = {
  nfts: {
    insured_value?: unknown;
    rarity?: unknown;
    attributes?: { trait_type?: unknown; value?: unknown }[];
  }[];
  next?: string;
};
export type StockPageRead = (code: string, tier: string, cursor?: string) => Promise<StockPage>;

type Stated = Pick<Pack, "code" | "tiers" | "ev">;

/**
 * A pack's whole stock, tier by tier: each tier's count and average insured value, what its tier question is priced
 * from, and how many of its Cards are of each franchise, what the pack's name and contents are read from. A listing
 * that disagrees with what the pack states (a Card outside its tier's range, a count or an expected value that does
 * not match) is not a reading: the sentence says why.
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
    let cursor: string | undefined;
    do {
      const { nfts, next } = await page(pack.code, key, cursor);
      for (const nft of nfts) {
        const value = Number(nft.insured_value);
        if (nft.rarity !== key || !Number.isFinite(value))
          throw new Error(`a ${key} listing holds another Card`);
        cents.push(Math.round(value * 100));
        const category = nft.attributes?.find((a) => a.trait_type === "Category")?.value;
        if (typeof category === "string") categories[category] = (categories[category] ?? 0) + 1;
      }
      cursor = next;
    } while (cursor);
    const outside = cents.filter((c) => !stated || c < stated.from * 100 || c >= stated.to * 100).length;
    if (outside > 0) return `${outside} ${key} Cards are outside the tier's range`;
    if (cents.length !== stated?.stock)
      return `${key} lists ${cents.length} Cards, the pack states ${stated?.stock}`;
    const meanCents = cents.length === 0 ? 0 : Math.round(cents.reduce((a, b) => a + b, 0) / cents.length);
    tiers.push({ n: cents.length, from: stated.from, meanCents, categories });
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
