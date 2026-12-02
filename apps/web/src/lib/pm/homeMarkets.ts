import { type Market, openAt } from "./market";

/** How many markets the first screen shows on a phone: the list holds the wide screen's, and the phone's CSS puts the rest away. */
export const HOME_MARKETS_PHONE = 4;
export const HOME_MARKETS_WIDE = 6;

/**
 * The first screen's markets (ticket 123) at `now`: the open ones, closing soonest first, as many as a wide screen shows.
 * "loading" until the first read answers; "none" when no market is open or the markets could not be read, and the section is
 * left out. A read that fails after one that answered keeps the markets it has.
 */
export function homeMarkets(
  read: { markets: readonly Market[] | undefined; failed: boolean },
  now: number,
): Market[] | "loading" | "none" {
  if (!read.markets) return read.failed ? "none" : "loading";
  const open = openAt(read.markets, now);
  if (open.length === 0) return "none";
  return open.sort((a, b) => a.end - b.end).slice(0, HOME_MARKETS_WIDE);
}
