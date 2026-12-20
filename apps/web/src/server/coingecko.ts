import { inGroups } from "@/lib/inGroups";
import { TOKEN_LOGO_HOSTS } from "@/lib/rip3d/cardImage";
import type { Market, Safety } from "@/lib/tokenVerdict";
import { definiteCache } from "./definiteCache";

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

/** What CoinGecko says a token is called and looks like, with or without a price. */
export type Listing = { symbol: string; name?: string; image?: string };

/** CoinGecko lists the token but states no price for it: nothing has traded it lately. A later read may find one. */
export class CoinGeckoNoPrice extends CoinGeckoUnavailable {
  constructor(readonly listing?: Listing) {
    super();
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
const MARKETS_PRUNE_AT = 5_000;

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | undefined => (v && typeof v === "object" ? (v as Raw) : undefined);
const num = (v: unknown): number | undefined => {
  const n = typeof v === "string" || typeof v === "number" ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : undefined;
};

const IMAGE_HOSTS = new Set(TOKEN_LOGO_HOSTS);

export function tokenImage(url: unknown): string | undefined {
  if (typeof url !== "string") return undefined;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && IMAGE_HOSTS.has(u.hostname) && !u.pathname.endsWith("missing.png")
      ? url
      : undefined;
  } catch {
    return undefined;
  }
}

/** CoinGecko lists it as a coin (`coingecko_coin_id`), which a copycat token sharing its ticker is not. */
const listedCoin = (a: Raw): boolean =>
  typeof a.coingecko_coin_id === "string" && a.coingecko_coin_id.length > 0;

/** The day's change of the first top pool whose base token is `address`: a pool that only quotes it moves with the other token. */
function ownChange(token: Raw, address: string, pools: Map<string, Raw>): number | undefined {
  for (const pool of topPools(token, pools)) {
    if (obj(obj(obj(pool.relationships)?.base_token)?.data)?.id !== `solana_${address}`) continue;
    return num(obj(obj(pool.attributes)?.price_change_percentage)?.h24);
  }
  return undefined;
}

/** The token's top pools CoinGecko sent with it, in its order. */
function topPools(token: Raw, pools: Map<string, Raw>): Raw[] {
  const listed = obj(obj(token.relationships)?.top_pools)?.data;
  return (Array.isArray(listed) ? listed : [])
    .map((ref) => pools.get(String(obj(ref)?.id)))
    .filter((pool) => pool !== undefined);
}

/** The largest reserve among the token's top pools, in dollars. */
function topPoolReserve(token: Raw, pools: Map<string, Raw>): number | undefined {
  const reserves = topPools(token, pools)
    .map((pool) => num(obj(pool.attributes)?.reserve_in_usd) ?? 0)
    .filter((reserve) => reserve > 0);
  return reserves.length ? Math.max(...reserves) : undefined;
}

function parseListing(token: Raw): Listing | undefined {
  const a = obj(token.attributes);
  if (!a) return undefined;
  const image = tokenImage(a.image_url);
  return {
    symbol: String(a.symbol ?? ""),
    ...(typeof a.name === "string" && a.name ? { name: a.name } : {}),
    ...(image ? { image } : {}),
  };
}

function parseMarket(token: Raw, pools: Map<string, Raw>): Market | undefined {
  const a = obj(token.attributes);
  const priceUsd = num(a?.price_usd);
  if (!a || priceUsd === undefined || priceUsd <= 0) return undefined;
  const image = tokenImage(a.image_url);
  const decimals = num(a.decimals);
  const volume24hUsd = num(obj(a.volume_usd)?.h24);
  const marketCapUsd = num(a.market_cap_usd) ?? num(a.fdv_usd);
  const change24h = typeof a.address === "string" ? ownChange(token, a.address, pools) : undefined;
  const topPoolUsd = topPoolReserve(token, pools);
  return {
    symbol: String(a.symbol ?? ""),
    ...(typeof a.name === "string" && a.name ? { name: a.name } : {}),
    priceUsd,
    ...(volume24hUsd === undefined ? {} : { volume24hUsd }),
    ...(marketCapUsd === undefined ? {} : { marketCapUsd }),
    ...(change24h === undefined ? {} : { change24h }),
    listed: listedCoin(a),
    reserveUsd: num(a.total_reserve_in_usd) ?? 0,
    ...(topPoolUsd === undefined ? {} : { topPoolUsd }),
    ...(image ? { image } : {}),
    ...(decimals !== undefined && Number.isInteger(decimals) && decimals >= 0 && decimals <= 18
      ? { decimals }
      : {}),
  };
}

const flag = (v: unknown): boolean | undefined => (v === "yes" ? true : v === "no" ? false : undefined);

function parseSafety(info: unknown, pools: unknown): Safety {
  const a = obj(obj(obj(info)?.data)?.attributes);
  const holders = obj(a?.holders);
  const fields = {
    trustScore: num(a?.gt_score),
    mintAuthority: flag(a?.mint_authority),
    freezeAuthority: flag(a?.freeze_authority),
    holders: num(holders?.count),
    top10Pct: num(obj(holders?.distribution_percentage)?.top_10),
  };
  const list = obj(pools)?.data;
  const listed = (Array.isArray(list) ? list : []).map((p) => obj(obj(p)?.attributes));
  const opened = listed.map((p) => Date.parse(String(p?.pool_created_at ?? ""))).filter(Number.isFinite);
  const known = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as Safety;
  return {
    ...known,
    ...(opened.length > 0 ? { firstPoolAt: Math.min(...opened) } : {}),
  };
}

/** A token CoinGecko's pool search found, on any network: `network` is CoinGecko's own id ("solana", "eth", "bsc"). */
export type FoundToken = {
  network: string;
  address: string;
  name: string;
  symbol: string;
  decimals?: number;
  image?: string;
  /** The money in the pools the search found it in, as each pool states it: a pool can claim a false amount. */
  liquidityUsd: number;
  /** CoinGecko lists it as a coin (`coingecko_coin_id`), which a copycat token sharing its ticker is not. */
  listed: boolean;
};

/** The tokens of one page of pool search results whose name or symbol holds the words, deepest first. */
function parseFound(body: unknown, words: string): FoundToken[] {
  const tokens = new Map<string, FoundToken>();
  const included = obj(body)?.included;
  for (const t of Array.isArray(included) ? included : []) {
    const token = obj(t);
    const a = obj(token?.attributes);
    const id = token?.type === "token" && typeof token.id === "string" ? token.id : undefined;
    const address = typeof a?.address === "string" ? a.address : undefined;
    const network =
      id && address && id.endsWith(`_${address}`) ? id.slice(0, -address.length - 1) : undefined;
    if (!a || !id || !address || !network) continue;
    const name = String(a.name ?? "");
    const symbol = String(a.symbol ?? "");
    if (!`${name}\n${symbol}`.toLowerCase().includes(words)) continue;
    const image = tokenImage(a.image_url);
    const decimals = num(a.decimals);
    tokens.set(id, {
      network,
      address,
      name: name || symbol,
      symbol,
      ...(decimals !== undefined && Number.isInteger(decimals) ? { decimals } : {}),
      ...(image ? { image } : {}),
      liquidityUsd: 0,
      listed: listedCoin(a),
    });
  }
  const pools = obj(body)?.data;
  for (const p of Array.isArray(pools) ? pools : []) {
    const pool = obj(p);
    const reserve = num(obj(pool?.attributes)?.reserve_in_usd) ?? 0;
    const rel = obj(pool?.relationships);
    for (const side of ["base_token", "quote_token"]) {
      const found = tokens.get(String(obj(obj(rel?.[side])?.data)?.id ?? ""));
      if (found) found.liquidityUsd += reserve;
    }
  }
  return [...tokens.values()].sort((a, b) => b.liquidityUsd - a.liquidityUsd);
}

/** One of Solana's largest tokens, as CoinGecko's coin markets rank them. */
export type LargeToken = {
  mint: string;
  name: string;
  symbol: string;
  image?: string;
  priceUsd?: number;
  marketCapUsd?: number;
};
/** How many of the largest are read: Kasor's list fills two pages with them while it has few tokens of its own. */
const LARGEST_COUNT = 50;
const MINTS_TTL_MS = 86_400_000;

/** Each coin CoinGecko lists on Solana, by its CoinGecko id. */
function parseSolanaMints(body: unknown): Map<string, string> {
  const mints = new Map<string, string>();
  for (const c of Array.isArray(body) ? body : []) {
    const coin = obj(c);
    const mint = obj(coin?.platforms)?.solana;
    if (typeof coin?.id === "string" && typeof mint === "string" && mint) mints.set(coin.id, mint);
  }
  return mints;
}

function parseLargest(body: unknown, mints: Map<string, string>): LargeToken[] {
  if (!Array.isArray(body)) throw new CoinGeckoUnavailable();
  return body.flatMap((c) => {
    const coin = obj(c);
    const mint = typeof coin?.id === "string" ? mints.get(coin.id) : undefined;
    if (!coin || !mint) return [];
    const symbol = String(coin.symbol ?? "").toUpperCase();
    const image = tokenImage(coin.image);
    const priceUsd = num(coin.current_price);
    const marketCapUsd = num(coin.market_cap) || num(coin.fully_diluted_valuation);
    return [
      {
        mint,
        name: String(coin.name ?? "") || symbol,
        symbol,
        ...(image ? { image } : {}),
        ...(priceUsd === undefined ? {} : { priceUsd }),
        ...(marketCapUsd === undefined ? {} : { marketCapUsd }),
      },
    ];
  });
}

export function createCoinGecko(deps: { keys: CoinGeckoKeys; fetch?: typeof fetch; now?: () => number }) {
  const fetchFn = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const plans = PLANS.filter((p) => deps.keys[p.plan]);

  async function ask(path: string): Promise<{ found: boolean; body: unknown }> {
    for (const p of plans) {
      try {
        const res = await fetchFn(`${p.base}${path}`, {
          headers: { [p.header]: deps.keys[p.plan] as string },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (res.status === 404) return { found: false, body: undefined };
        if (res.ok) return { found: true, body: await res.json() };
      } catch {}
    }
    throw new CoinGeckoUnavailable();
  }

  // A mint omitted from the response is unknown. A returned mint with no usable price (null) can be retried.
  const markets = new Map<string, { at: number; market: Market | null | undefined; listing?: Listing }>();
  const safeties = definiteCache<Safety | undefined>(SAFETY_TTL_MS, now);
  const prices = definiteCache<{ usd: number; local: number; readAt: number }>(MARKET_TTL_MS, now);
  const searches = definiteCache<FoundToken[]>(MARKET_TTL_MS, now);
  const solanaMints = definiteCache<Map<string, string>>(MINTS_TTL_MS, now);
  const largest = definiteCache<LargeToken[]>(MARKET_TTL_MS, now);

  async function readMarkets(mints: string[]): Promise<Map<string, Market>> {
    const fresh = (m: string) => {
      const hit = markets.get(m);
      return hit && now() - hit.at < MARKET_TTL_MS ? hit : undefined;
    };
    const missing = [...new Set(mints)].filter((m) => !fresh(m));
    const chunks: string[][] = [];
    for (let i = 0; i < missing.length; i += MULTI_MAX) chunks.push(missing.slice(i, i + MULTI_MAX));
    const readChunk = async (chunk: string[]) => {
      const at = now();
      const { body, found: ok } = await ask(
        `/onchain/networks/solana/tokens/multi/${chunk.join(",")}?include=top_pools`,
      );
      const found = new Map<string, { market: Market | null; listing?: Listing }>();
      const data = obj(body)?.data;
      const included = obj(body)?.included;
      const pools = new Map<string, Raw>();
      for (const p of Array.isArray(included) ? included : []) {
        const pool = obj(p);
        if (pool?.type === "pool" && typeof pool.id === "string") pools.set(pool.id, pool);
      }
      if (ok && !Array.isArray(data)) throw new CoinGeckoUnavailable();
      for (const t of Array.isArray(data) ? data : []) {
        const token = obj(t);
        const address = obj(token?.attributes)?.address;
        const market = token && parseMarket(token, pools);
        if (typeof address === "string")
          found.set(address, market ? { market } : { market: null, listing: token && parseListing(token) });
      }
      if (markets.size >= MARKETS_PRUNE_AT)
        for (const [m, hit] of markets) if (at - hit.at >= MARKET_TTL_MS) markets.delete(m);
      for (const m of chunk) markets.set(m, { at, market: undefined, ...found.get(m) });
    };
    await inGroups(chunks, 4, readChunk);
    const out = new Map<string, Market>();
    for (const m of mints) {
      const market = fresh(m)?.market;
      if (market) out.set(m, market);
    }
    return out;
  }

  function readUsdc(currency: string) {
    return prices.get(currency, async () => {
      const readAt = now();
      const vs = currency === "usd" ? "usd" : `usd,${currency}`;
      const { body } = await ask(`/simple/price?ids=usd-coin&vs_currencies=${vs}`);
      const usdc = obj(obj(body)?.["usd-coin"]);
      const usd = num(usdc?.usd);
      const local = num(usdc?.[currency]);
      if (!usd || !local || usd < 0 || local < 0) throw new CoinGeckoUnavailable();
      return { usd, local, readAt };
    });
  }

  return {
    /** One read: its body, or `found: false` for CoinGecko's 404. Throws `CoinGeckoUnavailable` when no key is answered. */
    read: ask,

    markets: readMarkets,

    /** Each token CoinGecko listed (priced or not), sharing `markets`' cache so a follow-up read costs no request. */
    async listings(mints: string[]): Promise<Map<string, Listing>> {
      await readMarkets(mints);
      const out = new Map<string, Listing>();
      for (const m of mints) {
        const hit = markets.get(m);
        if (!hit || now() - hit.at >= MARKET_TTL_MS) continue;
        const listing = hit.market ?? hit.listing;
        if (listing) out.set(m, listing);
      }
      return out;
    },

    /** One token's market and when CoinGecko was asked for it: a kept answer is up to `MARKET_TTL_MS` old. */
    async market(mint: string): Promise<{ market: Market; readAt: number } | undefined> {
      await readMarkets([mint]);
      const hit = markets.get(mint);
      if (!hit || now() - hit.at >= MARKET_TTL_MS) throw new CoinGeckoUnavailable();
      if (hit.market === null) throw new CoinGeckoNoPrice(hit.listing);
      return hit.market && { market: hit.market, readAt: hit.at };
    },

    safety(mint: string): Promise<Safety | undefined> {
      return safeties.get(mint, async () => {
        const base = `/onchain/networks/solana/tokens/${mint}`;
        const [info, pools] = await Promise.all([ask(`${base}/info`), ask(`${base}/pools?page=1`)]);
        return info.found ? parseSafety(info.body, pools.body) : undefined;
      });
    },

    /** Tokens on any network whose name or ticker holds the words, from the first page of CoinGecko's pool search. */
    search(query: string): Promise<FoundToken[]> {
      const words = query.trim().toLowerCase();
      return searches.get(words, async () => {
        const q = new URLSearchParams({ query: words, include: "base_token,quote_token", page: "1" });
        const { body } = await ask(`/onchain/search/pools?${q}`);
        return parseFound(body, words);
      });
    },

    /** Solana's largest meme tokens, largest market cap first: the ranking is kept a minute, the mints a day. */
    largest(): Promise<LargeToken[]> {
      return largest.get("solana-meme-coins", async () => {
        const q = new URLSearchParams({
          vs_currency: "usd",
          category: "solana-meme-coins",
          order: "market_cap_desc",
          per_page: String(LARGEST_COUNT),
          page: "1",
        });
        const [{ body }, mints] = await Promise.all([
          ask(`/coins/markets?${q}`),
          solanaMints.get("all", async () => {
            const list = await ask("/coins/list?include_platform=true");
            if (!Array.isArray(list.body)) throw new CoinGeckoUnavailable();
            return parseSolanaMints(list.body);
          }),
        ]);
        return parseLargest(body, mints);
      });
    },

    usdcMarket: () => readUsdc("usd"),
    async usdcPrice(currency: string) {
      const { usd, local } = await readUsdc(currency);
      return { usd, local };
    },
  };
}

export type CoinGecko = ReturnType<typeof createCoinGecko>;
