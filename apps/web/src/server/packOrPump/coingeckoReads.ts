// What Pack or Pump asks CoinGecko, and how its answers are read. Paths only: `client.ts` sends them with a key.
// The megafilter is on the Analyst plan only; every other read here is also on the Demo plan.

import type { Candle, Launch } from "./rule";

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | undefined => (v && typeof v === "object" ? (v as Raw) : undefined);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown): number | undefined => {
  const n = typeof v === "string" || typeof v === "number" ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : undefined;
};
const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined);
const strip = (id: unknown) => (typeof id === "string" ? id.replace(/^solana_/, "") : undefined);

/** How many coins a multi read takes at once on the Demo plan. */
export const MULTI_MAX = 30;
/** The Demo plan serves the newest 10 pages of 20 new pools. */
export const NEW_POOL_PAGES = 10;
/** Hourly candles read for one coin: the launch hour through the exit hour, with room. */
const CANDLES = 80;

export const paths = {
  newPools: (page: number) => `/onchain/networks/solana/new_pools?page=${page}&include=base_token,dex`,
  /** One hour of launches, `ageHours` to `ageHours + 1` hours old, newest first. Analyst plan only. */
  launchHour: (ageHours: number, page: number) =>
    `/onchain/pools/megafilter?networks=solana&pool_created_hour_min=${ageHours}&pool_created_hour_max=${ageHours + 1}` +
    `&sort=pool_created_at_desc&include=base_token,dex&page=${page}`,
  pools: (addresses: string[]) => `/onchain/networks/solana/pools/multi/${addresses.join(",")}`,
  tokens: (addresses: string[]) => `/onchain/networks/solana/tokens/multi/${addresses.join(",")}`,
  /** A pool's hourly candles, priced in `token`, ending before `beforeSec`. */
  poolHours: (pool: string, token: string, beforeSec: number) =>
    `/onchain/networks/solana/pools/${pool}/ohlcv/hour?token=${token}&before_timestamp=${beforeSec}&limit=${CANDLES}`,
};

/**
 * Launchpads sell a coin on a curve first; any other venue opened the coin's first pool straight on a DEX. The two
 * behave very differently (ticket 176's measurement), so the board says how each did.
 */
const LAUNCHPADS = new Set([
  "pump-fun",
  "meteora-dbc",
  "bags-fm",
  "raydium-launchlab",
  "letsbonk-fun",
  "moonshot",
  "stonkfun",
]);

/** The launches on a page of new pools or of the megafilter: one per pool, with its base token's name and picture. */
export function parseLaunches(body: unknown): Launch[] {
  const tokens = new Map<string, Raw>();
  for (const t of list(obj(body)?.included)) {
    const token = obj(t);
    const id = strip(token?.id);
    if (token?.type === "token" && id) tokens.set(id, obj(token.attributes) ?? {});
  }
  return list(obj(body)?.data).flatMap((p): Launch[] => {
    const pool = obj(p);
    const a = obj(pool?.attributes);
    const rel = obj(pool?.relationships);
    const address = str(a?.address);
    const token = strip(obj(obj(rel?.base_token)?.data)?.id);
    const dex = strip(obj(obj(rel?.dex)?.data)?.id);
    const at = Date.parse(String(a?.pool_created_at ?? ""));
    if (!address || !token || !dex || !Number.isFinite(at)) return [];
    const t = tokens.get(token);
    const symbol = str(t?.symbol) ?? String(a?.name ?? "").split(" / ")[0] ?? "";
    const image = str(t?.image_url);
    return [
      {
        pool: address,
        token,
        dex,
        origin: LAUNCHPADS.has(dex) ? "launchpad" : "dex",
        symbol,
        name: str(t?.name) ?? symbol,
        ...(image && !image.endsWith("missing.png") ? { image } : {}),
        launchSec: Math.floor(at / 1000),
      },
    ];
  });
}

/** Each pool's money traded in the last six hours, by address. */
export function parseSixHourVolumes(body: unknown): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of list(obj(body)?.data)) {
    const a = obj(obj(p)?.attributes);
    const address = str(a?.address);
    const volume = num(obj(a?.volume_usd)?.h6);
    if (address && volume !== undefined) out.set(address, volume);
  }
  return out;
}

export type TokenNow = { reserveUsd: number; topPool?: string };

/** Each token's liquidity across all its pools now, and its most liquid pool, by address. */
export function parseTokensNow(body: unknown): Map<string, TokenNow> {
  const out = new Map<string, TokenNow>();
  for (const t of list(obj(body)?.data)) {
    const token = obj(t);
    const address = str(obj(token?.attributes)?.address);
    if (!address) continue;
    const top = strip(obj(list(obj(obj(token?.relationships)?.top_pools)?.data)[0])?.id);
    out.set(address, {
      reserveUsd: num(obj(token?.attributes)?.total_reserve_in_usd) ?? 0,
      ...(top ? { topPool: top } : {}),
    });
  }
  return out;
}

/** A pool's hourly candles, oldest first. */
export function parseCandles(body: unknown): Candle[] {
  const rows = list(obj(obj(obj(body)?.data)?.attributes)?.ohlcv_list);
  return rows
    .flatMap((row): Candle[] => {
      const r = list(row).map(num);
      const [at, , , , close, volume] = r;
      return at !== undefined && close !== undefined && volume !== undefined ? [{ at, close, volume }] : [];
    })
    .sort((a, b) => a.at - b.at);
}
