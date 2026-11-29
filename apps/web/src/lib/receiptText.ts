import { niceName } from "./cardName";
import { formatSigned } from "./money";
import type { FilledTrade, SimulatedTrade } from "./trade";
import { isFilled, markTrade } from "./trade";

/** The longest short name, in characters; a longer name is cut at a word. */
export const SHORT_NAME_MAX = 26;

/** A Card's name for the head of a receipt: whole when it fits, else cut after the last word that fits, with "…". */
export function shortName(name: string, max = SHORT_NAME_MAX): { short: string; cut: boolean } {
  const nice = niceName(name).trim();
  if (nice.length <= max) return { short: nice, cut: false };
  const words = nice.split(/\s+/);
  let short = words[0] ?? "";
  for (const word of words.slice(1)) {
    if (`${short} ${word}`.length > max) break;
    short = `${short} ${word}`;
  }
  return { short: `${short}…`, cut: true };
}

/** "SOL Long 3x": the market, the side and the leverage of a trade. */
export function tradeTitle(trade: SimulatedTrade): string {
  return `${trade.market} ${trade.side === "long" ? "Long" : "Short"} ${trade.leverage}x`;
}

/** A signed result as the receipt writes it: "+$1.75" or "−$4.88" with a true minus sign. */
export function signedResult(baseUnits: bigint): string {
  return formatSigned(baseUnits).replace("-", "−");
}

/** A closed trade's result in USDC base units; undefined until it has an exit price. */
export function tradeResult(trade: SimulatedTrade): bigint | undefined {
  if (!isFilled(trade) || trade.exitPrice === undefined) return undefined;
  return markTrade(trade as FilledTrade, trade.exitPrice).pnl;
}

/** A price of a prediction contract in USD micro-units as cents: 620000 reads "62¢". */
export function contractCents(micro: bigint): string {
  return `${(micro + 5_000n) / 10_000n}¢`;
}
