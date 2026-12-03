import { niceName } from "./cardName";
import { formatCents } from "./money";
import type { FilledTrade, SimulatedTrade } from "./trade";
import { isFilled, markTrade, realBack } from "./trade";

export const SHORT_NAME_MAX = 26;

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

export function tradeTitle(trade: SimulatedTrade): string {
  return `${trade.market} ${trade.side === "long" ? "Long" : "Short"} ${trade.leverage}x`;
}

export function signedResult(baseUnits: bigint): string {
  const abs = baseUnits < 0n ? -baseUnits : baseUnits;
  const text = formatCents(abs);
  if (text === formatCents(0n)) return text;
  return `${baseUnits < 0n ? "−" : "+"}${text}`;
}

export function resultTone(baseUnits: bigint): "profit" | "loss" | undefined {
  const text = signedResult(baseUnits);
  return text.startsWith("+") ? "profit" : text.startsWith("−") ? "loss" : undefined;
}

export function ofLoan<T extends { loanNumber: bigint }>(
  item: T | undefined,
  exit: { loanNumber: bigint } | undefined,
): T | undefined {
  return item && exit && item.loanNumber !== exit.loanNumber ? undefined : item;
}

export function tradeResult(trade: SimulatedTrade): bigint | undefined {
  const back = realBack(trade);
  if (back !== undefined) return back - trade.collateral;
  if (!isFilled(trade) || trade.exitPrice === undefined) return undefined;
  return markTrade(trade as FilledTrade, trade.exitPrice).pnl;
}

export function contractCents(micro: bigint): string {
  return `${(micro + 5_000n) / 10_000n}¢`;
}
