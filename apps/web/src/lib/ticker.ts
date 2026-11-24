import { changeText, type Stats, statsChange } from "./marketStats";
import { MARKET_KEYS, type MarketKey } from "./markets";
import { formatUsdc } from "./money";

/** What has been fetched so far for each market: the live price, and Coinbase's 24-hour stats. */
export type Quotes = {
  prices: Partial<Record<MarketKey, bigint>>;
  stats: Partial<Record<MarketKey, Stats>>;
};

/**
 * The line the ticker ring carries: each market's symbol, then its price and 24-hour change as far as they have been
 * fetched. Nothing here is made up: before the first answer the line is only the symbols, and a number appears only when it
 * came from the same source the trade ticket's tiles read.
 */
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
