import { CC_API, type Network } from "@/lib/config";
import type { Pack } from "@/lib/packs";
import { quoteBuy } from "@/lib/tokenSwap";
import { definiteCache } from "../definiteCache";
import { type StockValues, stockIsCurrent } from "../packSplit/pricing";
import { listingPages, readPackStock } from "../packSplit/stockRead";
import { TOKEN_PACK_LIMITS, USDC_MINT } from "./eligibility";
import { MAX_ROUTE_QUOTES } from "./routes";

export async function comparePack(
  pack: Pick<Pack, "price" | "buybackPct" | "tiers" | "ev" | "unsupportedDistribution">,
  stock: StockValues,
  quote: (amount: bigint) => Promise<bigint | undefined>,
  { usdcOnly = false, aboveUsdc }: { usdcOnly?: boolean; aboveUsdc?: string } = {},
) {
  if (pack.unsupportedDistribution || !stockIsCurrent(pack, stock) || pack.buybackPct <= 0) return;
  const weighted = new Map<bigint, number>();
  for (const [i, tier] of pack.tiers.entries()) {
    if (!Number.isFinite(tier.odds) || tier.odds < 0 || tier.odds > 1) return;
    if (tier.odds === 0) continue;
    const reading = stock.tiers[i];
    if (!reading?.values?.length || reading.values.length !== reading.n) return;
    // The stock keeper tolerates a small lag. A missing Card can still change the odds of beating a direct buy.
    if (reading.n !== tier.stock) return;
    let totalCents = 0;
    for (const cents of reading.values) {
      if (!Number.isSafeInteger(cents) || cents <= 0 || cents < tier.from * 100 || cents >= tier.to * 100)
        return;
      totalCents += cents;
      const sale = BigInt(cents) * BigInt(Math.round(pack.buybackPct * 100));
      weighted.set(sale, (weighted.get(sale) ?? 0) + tier.odds / reading.n);
    }
    if (Math.round(totalCents / reading.n) !== reading.meanCents) return;
  }
  const sizes = [...weighted.keys()].sort((a, b) => Number(a - b));
  const low = sizes[0],
    high = sizes.at(-1);
  let below = 0;
  const typical = sizes.find((size) => {
    below += weighted.get(size) ?? 0;
    return below >= 0.5 - 1e-12;
  });
  if (!low || !high || !typical || Math.abs(pack.tiers.reduce((sum, t) => sum + t.odds, 0) - 1) > 1e-6)
    return;
  const budget = BigInt(Math.round(pack.price * 1e6));
  const asked = new Set([budget, low, typical, high, ...sizes]);
  const results = new Map<bigint, bigint>();
  const limit = aboveUsdc === undefined ? undefined : BigInt(aboveUsdc);
  for (const size of asked) {
    if (limit !== undefined && size > limit) continue;
    if (!usdcOnly && asked.size > MAX_ROUTE_QUOTES && ![budget, low, typical, high].includes(size)) continue;
    const units = usdcOnly ? size : await quote(size);
    if (units && units > 0n) results.set(size, units);
  }
  const row = (size: bigint) => ({ usdc: size.toString(), units: results.get(size)?.toString() ?? null });
  const direct = results.get(budget);
  const chance = { better: 0, equal: 0, worse: 0 };
  const complete = direct && results.size === asked.size;
  if (complete) {
    for (const [size, weight] of weighted) {
      const out = results.get(size);
      if (out) chance[out > direct ? "better" : out === direct ? "equal" : "worse"] += weight;
    }
  }
  return {
    direct: row(budget),
    low: row(low),
    typical: row(typical),
    high: row(high),
    ...(complete ? { chance } : {}),
  };
}

const values = definiteCache<StockValues | undefined>(TOKEN_PACK_LIMITS.freshMs);
const loading = new Map<string, Promise<StockValues | undefined>>();
async function detailed(pack: Pack, stock: StockValues, now: number) {
  if (stock.tiers.every((t) => t.values)) return stock;
  const pending = loading.get(pack.code);
  if (pending) return pending;
  const load = values
    .get(pack.code, async () => {
      let pages = 0;
      const read = listingPages(CC_API, 100);
      const result = await readPackStock(
        pack,
        async (...args) => {
          if (++pages > 32) throw new Error("Waiting for a complete stock reading");
          return read(...args);
        },
        new Date(now).toISOString(),
      );
      return typeof result === "string" ? undefined : result;
    })
    .finally(() => loading.delete(pack.code));
  loading.set(pack.code, load);
  return load;
}

const comparisons = definiteCache<Comparison | undefined>(TOKEN_PACK_LIMITS.freshMs);
type Comparison = {
  at: number;
  network: Network;
  prices: NonNullable<Awaited<ReturnType<typeof comparePack>>>;
};
export async function comparison(
  mint: string,
  pack: Pack,
  stock: StockValues,
  network: Network,
  aboveUsdc?: string,
) {
  const result = await comparisons.get(
    JSON.stringify([
      mint,
      pack.code,
      pack.price,
      pack.buybackPct,
      pack.unsupportedDistribution,
      pack.ev,
      pack.tiers,
      stock.date,
      network,
      aboveUsdc,
    ]),
    async () => {
      const listing = await detailed(pack, stock, Date.now());
      if (!listing) return;
      const at = Date.now();
      const prices = await comparePack(
        pack,
        listing,
        async (usdc) => {
          try {
            const q = await quoteBuy({ outputMint: mint, usdc });
            return q.outAmount;
          } catch {
            return;
          }
        },
        { usdcOnly: mint === USDC_MINT, aboveUsdc },
      );
      if (prices && Date.now() - at < TOKEN_PACK_LIMITS.freshMs) return { at, network, prices };
    },
  );
  return result && Date.now() - result.at < TOKEN_PACK_LIMITS.freshMs ? result : undefined;
}
