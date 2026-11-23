import { MARKETS, type MarketKey } from "./markets";

export type Stats = { open: bigint; last: bigint };

const MICRO = 1_000_000;

/** Coinbase's 24-hour stats: the price 24 hours ago (`open`) and the last price, in USD micro-units. */
export function parseStats(body: unknown): Stats | undefined {
  const b = body as { open?: unknown; last?: unknown };
  const open = Number(b?.open);
  const last = Number(b?.last);
  if (!(open > 0) || !(last > 0)) return undefined;
  return { open: BigInt(Math.round(open * MICRO)), last: BigInt(Math.round(last * MICRO)) };
}

/** The 24-hour change as a fraction: 0.045 is up 4.5%. */
export function statsChange(stats: Stats): number {
  return Number(stats.last - stats.open) / Number(stats.open);
}

export function changeText(change: number | undefined): string {
  if (change === undefined || !Number.isFinite(change)) return "";
  const pct = Math.abs(change * 100).toFixed(1);
  if (pct === "0.0") return "0.0%";
  return `${change < 0 ? "−" : "+"}${pct}%`;
}

export async function fetchStats(market: MarketKey): Promise<Stats | undefined> {
  try {
    const res = await fetch(
      `https://api.exchange.coinbase.com/products/${MARKETS[market].coinbaseProduct}/stats`,
    );
    return res.ok ? parseStats(await res.json()) : undefined;
  } catch {
    return undefined;
  }
}
