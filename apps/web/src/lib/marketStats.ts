import { MARKETS, type MarketKey } from "./markets";

export type Stats = { open: bigint; last: bigint };

const MICRO = 1_000_000;

export function parseStats(body: unknown): Stats | undefined {
  const b = body as { open?: unknown; last?: unknown };
  const open = Number(b?.open);
  const last = Number(b?.last);
  if (!(open > 0) || !(last > 0)) return undefined;
  return { open: BigInt(Math.round(open * MICRO)), last: BigInt(Math.round(last * MICRO)) };
}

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
