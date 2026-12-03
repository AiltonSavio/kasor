import { type Market, openAt } from "./market";

export const HOME_MARKETS_PHONE = 4;
export const HOME_MARKETS_WIDE = 6;

export function homeMarkets(
  read: { markets: readonly Market[] | undefined; failed: boolean },
  now: number,
): Market[] | "loading" | "none" {
  if (!read.markets) return read.failed ? "none" : "loading";
  const open = openAt(read.markets, now);
  if (open.length === 0) return "none";
  return open.sort((a, b) => a.end - b.end).slice(0, HOME_MARKETS_WIDE);
}
