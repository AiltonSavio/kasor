import { changeText, type Stats, statsChange } from "./marketStats";
import { MARKET_KEYS, type MarketKey } from "./markets";
import { formatUsdc } from "./money";

export type Quotes = {
  prices: Partial<Record<MarketKey, bigint>>;
  stats: Partial<Record<MarketKey, Stats>>;
};

export function tickerLine(q: Quotes): string {
  return MARKET_KEYS.map((m) => {
    const price = q.prices[m];
    const stats = q.stats[m];
    const change = stats ? changeText(statsChange(stats)) : "";
    return [m, price !== undefined ? formatUsdc(price) : "", change].filter(Boolean).join(" ");
  })
    .map((part) => `${part} · `)
    .join("");
}
