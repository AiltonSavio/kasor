import { getMarket, type LiveMarket } from "./api";
import { inBand } from "./band";
import type { PredictChoice } from "./markets";
import type { PredictKind } from "./rule";

/** Keyless requests to the market API are limited to one every two seconds; each read here is spaced beyond that. */
export const LIVE_READ_GAP_MS = 2_500;

export type LivePrices = Record<string, Pick<LiveMarket, "yesPriceUsd" | "noPriceUsd">>;

/**
 * A choice with its options priced as the markets are now. The list the ticket chose from can be more than a minute old, and a
 * five-minute market moves by tens of cents in that time, so the price a Player accepts is the one read while they look at it.
 * As in the list, a side priced out of the band is not offered; a market not read yet keeps its listed price.
 */
export function withLivePrices(choice: PredictChoice, live: LivePrices): PredictChoice {
  const price = (kind: PredictKind, value: bigint | null) =>
    value === null || kind === "round" || inBand(value) ? value : null;
  return {
    ...choice,
    options: choice.options.map((o) => {
      const now = live[o.marketId];
      return now
        ? {
            ...o,
            yesPriceUsd: price(choice.kind, now.yesPriceUsd),
            noPriceUsd: price(choice.kind, now.noPriceUsd),
          }
        : o;
    }),
  };
}

/**
 * Reads the given markets one after another, again and again, until stopped: each read is reported as it arrives, a market
 * that cannot be read keeps its last price. Returns the stop.
 */
export function watchMarkets(
  marketIds: readonly string[],
  onPrice: (marketId: string, market: LiveMarket) => void,
  deps: {
    getMarket?: (marketId: string) => Promise<LiveMarket>;
    sleep?: (ms: number) => Promise<void>;
  } = {},
): () => void {
  let stopped = false;
  const read = deps.getMarket ?? ((id: string) => getMarket(id));
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  void (async () => {
    while (!stopped && marketIds.length > 0) {
      for (const id of marketIds) {
        if (stopped) return;
        try {
          const market = await read(id);
          if (!stopped) onPrice(id, market);
        } catch {
          // the last price stays
        }
        await sleep(LIVE_READ_GAP_MS);
      }
    }
  })();
  return () => {
    stopped = true;
  };
}
