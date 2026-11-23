import { MARKETS, type MarketKey } from "./markets";
import type { FilledTrade } from "./trade";

export type Candle = { time: number; close: bigint };
export type PnlPoint = { time: number; price: bigint; pnl: bigint };

const MICRO = 1_000_000;
const SIZES = [60, 300, 900, 3600, 21_600, 86_400];
const MAX_CANDLES = 300;

/** Coinbase Exchange candles are `[time, low, high, open, close, volume]`, newest first; this keeps time and close, oldest first. */
export function parseCandles(body: unknown): Candle[] {
  if (!Array.isArray(body)) return [];
  const out: Candle[] = [];
  for (const row of body) {
    if (!Array.isArray(row) || row.length < 5) continue;
    const time = Number(row[0]);
    const close = Number(row[4]);
    if (Number.isFinite(time) && Number.isFinite(close) && close > 0)
      out.push({ time, close: BigInt(Math.round(close * MICRO)) });
  }
  return out.sort((a, b) => a.time - b.time);
}

/** The finest candle size, in seconds, that keeps a span of `spanSeconds` within the 300 candles one request returns. */
export function chooseGranularity(spanSeconds: number): number {
  return SIZES.find((g) => spanSeconds / g <= MAX_CANDLES) ?? SIZES[SIZES.length - 1] ?? 86_400;
}

export function candlesUrl(market: MarketKey, granularity: number, startIso: string, endIso: string): string {
  return `https://api.exchange.coinbase.com/products/${MARKETS[market].coinbaseProduct}/candles?granularity=${granularity}&start=${startIso}&end=${endIso}`;
}

/** A market's USD closes from `fromSeconds` to `toSeconds`, from Coinbase's public candles (CORS open). Empty when it cannot be read. */
export async function fetchCandles(
  market: MarketKey,
  fromSeconds: number,
  toSeconds: number,
): Promise<Candle[]> {
  const granularity = chooseGranularity(Math.max(toSeconds - fromSeconds, 60));
  const iso = (s: number) => new Date(s * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
  try {
    const res = await fetch(candlesUrl(market, granularity, iso(fromSeconds), iso(toSeconds)));
    return res.ok ? parseCandles(await res.json()) : [];
  } catch {
    return [];
  }
}

/** The position's profit and loss at each close, since entry. */
export function pnlSeries(trade: FilledTrade, candles: Candle[]): PnlPoint[] {
  const size = trade.collateral * BigInt(trade.leverage);
  const direction = trade.side === "long" ? 1n : -1n;
  return candles.map((c) => ({
    time: c.time,
    price: c.close,
    pnl: (direction * size * (c.close - trade.entryPrice)) / trade.entryPrice,
  }));
}

/**
 * The chart's points: the entry itself, every candle close after it, and the live mark now. Two points at least, so a
 * position opened a moment ago still draws; candles from before the entry are left out.
 */
export function chartPoints(
  candles: Candle[],
  entry: { time: number; price: bigint },
  mark: { time: number; price: bigint },
): { time: number; price: bigint }[] {
  const between = candles
    .filter((c) => c.time > entry.time && c.time < mark.time)
    .map((c) => ({ time: c.time, price: c.close }));
  return [entry, ...between, mark];
}

export type ChartRange = "1H" | "1D" | "1W";
export const RANGE_SECONDS: Record<ChartRange, number> = { "1H": 3600, "1D": 86_400, "1W": 604_800 };

/** Where a chart range starts, in unix seconds, counting back from `nowSeconds`. */
export function rangeStart(range: ChartRange, nowSeconds: number): number {
  return nowSeconds - RANGE_SECONDS[range];
}
