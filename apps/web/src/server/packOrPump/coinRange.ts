// Pack or Pump against one coin: what $1 held three days did, from every start hour of the coin's last 30 days. The rule
// and the reads of CoinGecko's answers it needs, in one place.

import { NETWORKS } from "@/lib/config";
import { ESTABLISHED } from "@/lib/tokenVerdict";
import { tokenImage } from "../coingecko";
import { HOLD_HOURS, HOUR, MIN_HOLDS, RANGE_HOURS } from "./rule";

/** Chips for the coins trending on Solana. */
export const TRENDING_CHIPS = 6;

export type Coin = { mint: string; symbol: string; name: string; image?: string };
export type SourcePool = { address: string; name: string; dex: string };

/** Every three-day hold of a coin's prices, as what $1 in came back as. */
export type Holds = {
  /** The lowest, the middle and the highest of every hold. */
  worst: number;
  typical: number;
  best: number;
  holds: number;
  /** Closed hours of prices the holds came from: 720 is the full 30 days. */
  hours: number;
  /** The first entry and the last exit, as the closes of their hours. */
  fromSec: number;
  toSec: number;
};

export type CoinRange =
  | ({ state: "measured"; coin: Coin; pool: SourcePool } & Holds)
  | { state: "too-new"; coin: Coin; pool: SourcePool; hours: number }
  | { state: "no-pool"; coin: Coin }
  | { state: "unknown" };

type HourClose = { at: number; close: number };

/**
 * Every hold of `HOLD_HOURS` in the last `RANGE_HOURS` closed hours: in at an hour's close, out at the close
 * `HOLD_HOURS` later. An hour with no trade keeps the last close. Under `MIN_HOLDS` holds the coin is too new: only its
 * hours of prices are told.
 */
export function holdRange(
  candles: readonly HourClose[],
  nowSec: number,
): ({ kind: "holds" } & Holds) | { kind: "too-new"; hours: number } {
  const closed = candles.filter((c) => c.at + HOUR <= nowSec && c.close > 0).sort((a, b) => a.at - b.at);
  const last = closed[closed.length - 1];
  const first = closed[0];
  if (!last || !first) return { kind: "too-new", hours: 0 };
  const start = Math.max(first.at, last.at - (RANGE_HOURS - 1) * HOUR);
  const byHour = new Map(closed.map((c) => [c.at, c.close]));
  let price = closed.filter((c) => c.at <= start).pop()?.close ?? first.close;
  const grid: number[] = [];
  for (let at = start; at <= last.at; at += HOUR) {
    price = byHour.get(at) ?? price;
    grid.push(price);
  }
  const ratios: number[] = [];
  for (let i = 0; i + HOLD_HOURS < grid.length; i++)
    ratios.push((grid[i + HOLD_HOURS] as number) / (grid[i] as number));
  if (ratios.length < MIN_HOLDS) return { kind: "too-new", hours: grid.length };
  ratios.sort((a, b) => a - b);
  const mid = ratios.length / 2;
  const typical =
    ratios.length % 2 === 1
      ? (ratios[Math.floor(mid)] as number)
      : ((ratios[mid - 1] as number) + (ratios[mid] as number)) / 2;
  return {
    kind: "holds",
    worst: ratios[0] as number,
    typical,
    best: ratios[ratios.length - 1] as number,
    holds: ratios.length,
    hours: grid.length,
    fromSec: start + HOUR,
    toSec: last.at + HOUR,
  };
}

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | undefined => (v && typeof v === "object" ? (v as Raw) : undefined);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.length > 0 ? v : undefined);
const strip = (id: unknown) => (typeof id === "string" ? id.replace(/^solana_/, "") : undefined);

/** Coins a trending chip never offers: what a pack is paid in and what pools are priced in. */
const NOT_COINS: ReadonlySet<string> = new Set([...ESTABLISHED, NETWORKS.mainnet.usdcMint]);

function coinOf(mint: string, token: Raw | undefined, fallbackSymbol = ""): Coin {
  const symbol = str(token?.symbol) ?? fallbackSymbol;
  const image = tokenImage(token?.image_url);
  return { mint, symbol, name: str(token?.name) ?? symbol, ...(image ? { image } : {}) };
}

/** A trending coin and when its trending pool opened (0 when CoinGecko does not say). */
export type TrendingCoin = {
  coin: Coin;
  openedSec: number;
  /** The trending pool's price change over 24 hours, in percent, when CoinGecko states one. */
  change24h?: number;
};

/** A coin offered as a chip: measured, with its range, so a tap on it draws at once. */
export type ChipCoin = Coin & { range: CoinRange & { state: "measured" }; change24h?: number };

/** The fewest hours of prices a coin is measured on: one hold, the holds a range needs, and the hour still open. */
export const MEASURABLE_AFTER_SEC = (HOLD_HOURS + MIN_HOLDS + 1) * HOUR;

/** The coins of Solana's trending pools, in CoinGecko's order, each once. */
export function parseTrending(body: unknown): TrendingCoin[] {
  const tokens = new Map<string, Raw>();
  for (const t of list(obj(body)?.included)) {
    const token = obj(t);
    const id = strip(token?.id);
    if (token?.type === "token" && id) tokens.set(id, obj(token.attributes) ?? {});
  }
  const seen = new Set<string>();
  const out: TrendingCoin[] = [];
  for (const p of list(obj(body)?.data)) {
    const pool = obj(p);
    const mint = strip(obj(obj(obj(pool?.relationships)?.base_token)?.data)?.id);
    if (!mint || seen.has(mint) || NOT_COINS.has(mint)) continue;
    seen.add(mint);
    const attributes = obj(pool?.attributes);
    const name = String(attributes?.name ?? "").split(" / ")[0] ?? "";
    const opened = Date.parse(String(attributes?.pool_created_at ?? ""));
    const stated = obj(attributes?.price_change_percentage)?.h24;
    const change = stated === undefined || stated === null || stated === "" ? Number.NaN : Number(stated);
    out.push({
      coin: coinOf(mint, tokens.get(mint), name),
      openedSec: Number.isFinite(opened) ? opened / 1000 : 0,
      ...(Number.isFinite(change) ? { change24h: change } : {}),
    });
  }
  return out;
}

/** A token's answer with its top pools: the coin, and its deepest pool when it has one. */
export function parseTokenPools(mint: string, body: unknown): { coin: Coin; pool?: SourcePool } {
  const coin = coinOf(mint, obj(obj(obj(body)?.data)?.attributes));
  const listed = new Set(
    list(obj(obj(obj(obj(body)?.data)?.relationships)?.top_pools)?.data).map((p) => strip(obj(p)?.id)),
  );
  let deepest: { pool: SourcePool; reserve: number } | undefined;
  for (const p of list(obj(body)?.included)) {
    const pool = obj(p);
    const a = obj(pool?.attributes);
    const address = str(a?.address);
    if (pool?.type !== "pool" || !address || !listed.has(address)) continue;
    const reserve = Number(a?.reserve_in_usd ?? 0);
    const dex = strip(obj(obj(obj(pool?.relationships)?.dex)?.data)?.id) ?? "";
    if (!deepest || reserve > deepest.reserve)
      deepest = { pool: { address, name: str(a?.name) ?? coin.symbol, dex }, reserve };
  }
  return { coin, ...(deepest ? { pool: deepest.pool } : {}) };
}

export const rangePaths = {
  trending: "/onchain/networks/solana/trending_pools?include=base_token&page=1",
  token: (mint: string) => `/onchain/networks/solana/tokens/${mint}?include=top_pools`,
  /** One more than the hours measured: CoinGecko's newest candle is the hour still open, which is never measured. */
  hours: (pool: string, mint: string) =>
    `/onchain/networks/solana/pools/${pool}/ohlcv/hour?aggregate=1&limit=${RANGE_HOURS + 1}&currency=usd&token=${mint}`,
};
