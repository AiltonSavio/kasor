import type { Market, Safety } from "@/lib/tokenVerdict";

/**
 * CoinGecko's API, from the server only: the keys never reach the browser (`scripts/check-client-secrets.mjs` fails a build
 * that carries them). The Analyst key (`COINGECKO_PRO_API_KEY`) is asked first; when it is missing, refused, over its limit
 * or down, the free Demo key (`COINGECKO_DEMO_API_KEY`) is asked instead. CoinGecko's on-chain endpoints refuse requests
 * with no key at all (ticket 110), so with neither key every read fails as `CoinGeckoUnavailable`.
 *
 * Answers are kept briefly (CoinGecko's own `max-age` is 30 s, `s-maxage` 60 s): prices and markets for a minute, safety
 * flags for five. A failed read is never kept.
 */
export type CoinGeckoKeys = { pro?: string; demo?: string };

export function coinGeckoKeys(env: Record<string, string | undefined>): CoinGeckoKeys {
  const pro = env.COINGECKO_PRO_API_KEY?.trim();
  const demo = env.COINGECKO_DEMO_API_KEY?.trim();
  return { ...(pro ? { pro } : {}), ...(demo ? { demo } : {}) };
}

export class CoinGeckoUnavailable extends Error {
  constructor() {
    super("CoinGecko could not be read");
  }
}

const PLANS = [
  { plan: "pro", base: "https://pro-api.coingecko.com/api/v3", header: "x-cg-pro-api-key" },
  { plan: "demo", base: "https://api.coingecko.com/api/v3", header: "x-cg-demo-api-key" },
] as const;

export const MARKET_TTL_MS = 60_000;
export const SAFETY_TTL_MS = 300_000;
/** CoinGecko's `tokens/multi` takes 30 addresses a request on the Demo plan. */
const MULTI_MAX = 30;
const TIMEOUT_MS = 8_000;

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | undefined => (v && typeof v === "object" ? (v as Raw) : undefined);
const num = (v: unknown): number | undefined => {
  const n = typeof v === "string" || typeof v === "number" ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : undefined;
};

/** One token's market from a `tokens/multi?include=top_pools` answer; undefined without a price. */
function parseMarket(token: Raw, pools: Map<string, Raw>): Market | undefined {
  const a = obj(token.attributes);
  const priceUsd = num(a?.price_usd);
  if (!a || priceUsd === undefined || priceUsd <= 0) return undefined;
  const topPools = obj(obj(token.relationships)?.top_pools)?.data;
  const top = Array.isArray(topPools) ? topPools[0] : undefined;
  const pool = pools.get(String(obj(top)?.id ?? ""));
  const opened = Date.parse(String(obj(pool?.attributes)?.pool_created_at ?? ""));
  return {
    symbol: String(a.symbol ?? ""),
    priceUsd,
    reserveUsd: num(a.total_reserve_in_usd) ?? 0,
    ...(Number.isFinite(opened) ? { marketOpenedAt: opened } : {}),
  };
}

function parseSafety(body: unknown): Safety {
  const a = obj(obj(obj(body)?.data)?.attributes);
  const top10Pct = num(obj(obj(a?.holders)?.distribution_percentage)?.top_10);
  return {
    freezeAuthority: a?.freeze_authority === "yes",
    honeypot: a?.is_honeypot === "yes",
    ...(top10Pct === undefined ? {} : { top10Pct }),
  };
}

export function createCoinGecko(deps: { keys: CoinGeckoKeys; fetch?: typeof fetch; now?: () => number }) {
  const fetchFn = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const plans = PLANS.filter((p) => deps.keys[p.plan]);

  /** The body of a 200 or a 404 (`found: false`) from the first plan that answers; anything else tries the next plan. */
  async function ask(path: string): Promise<{ found: boolean; body: unknown }> {
    for (const p of plans) {
      try {
        const res = await fetchFn(`${p.base}${path}`, {
          headers: { [p.header]: deps.keys[p.plan] as string },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (res.status === 404) return { found: false, body: undefined };
        if (res.ok) return { found: true, body: await res.json() };
      } catch {
        // the next plan is asked
      }
    }
    throw new CoinGeckoUnavailable();
  }

  const markets = new Map<string, { at: number; market: Market | undefined }>();
  const kept = new Map<string, { at: number; value: unknown }>();
  async function cached<V>(key: string, ttlMs: number, read: () => Promise<V>): Promise<V> {
    const hit = kept.get(key);
    if (hit && now() - hit.at < ttlMs) return hit.value as V;
    const value = await read();
    kept.set(key, { at: now(), value });
    return value;
  }

  return {
    /** Each mint's market; a mint CoinGecko has no priced market for is left out. */
    async markets(mints: string[]): Promise<Map<string, Market>> {
      const fresh = (m: string) => {
        const hit = markets.get(m);
        return hit && now() - hit.at < MARKET_TTL_MS ? hit : undefined;
      };
      const missing = [...new Set(mints)].filter((m) => !fresh(m));
      for (let i = 0; i < missing.length; i += MULTI_MAX) {
        const chunk = missing.slice(i, i + MULTI_MAX);
        const { body } = await ask(
          `/onchain/networks/solana/tokens/multi/${chunk.join(",")}?include=top_pools`,
        );
        const b = obj(body);
        const pools = new Map<string, Raw>();
        for (const p of Array.isArray(b?.included) ? b.included : []) {
          const pool = obj(p);
          if (pool && typeof pool.id === "string") pools.set(pool.id, pool);
        }
        const found = new Map<string, Market>();
        for (const t of Array.isArray(b?.data) ? b.data : []) {
          const token = obj(t);
          const address = obj(token?.attributes)?.address;
          const market = token && parseMarket(token, pools);
          if (typeof address === "string" && market) found.set(address, market);
        }
        const at = now();
        for (const m of chunk) markets.set(m, { at, market: found.get(m) });
      }
      const out = new Map<string, Market>();
      for (const m of mints) {
        const market = fresh(m)?.market;
        if (market) out.set(m, market);
      }
      return out;
    },

    /** The mint's safety flags, or undefined when CoinGecko does not know it. */
    safety(mint: string): Promise<Safety | undefined> {
      return cached(`info:${mint}`, SAFETY_TTL_MS, async () => {
        const { found, body } = await ask(`/onchain/networks/solana/tokens/${mint}/info`);
        return found ? parseSafety(body) : undefined;
      });
    },

    /** USDC's price in dollars and in `currency` (a code `fiatCode` accepted). */
    usdcPrice(currency: string): Promise<{ usd: number; local: number }> {
      return cached(`price:${currency}`, MARKET_TTL_MS, async () => {
        const vs = currency === "usd" ? "usd" : `usd,${currency}`;
        const { body } = await ask(`/simple/price?ids=usd-coin&vs_currencies=${vs}`);
        const usdc = obj(obj(body)?.["usd-coin"]);
        const usd = num(usdc?.usd);
        const local = num(usdc?.[currency]);
        if (!usd || !local) throw new CoinGeckoUnavailable();
        return { usd, local };
      });
    },
  };
}

export type CoinGecko = ReturnType<typeof createCoinGecko>;
