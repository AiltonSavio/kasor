import { getMarket, type LiveMarket } from "./api";
import { inBand } from "./band";
import type { PredictChoice } from "./markets";
import type { PredictKind } from "./rule";

export const LIVE_READ_GAP_MS = 2_500;

export type LivePrices = Record<string, Pick<LiveMarket, "yesPriceUsd" | "noPriceUsd">>;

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
        } catch {}
        await sleep(LIVE_READ_GAP_MS);
      }
    }
  })();
  return () => {
    stopped = true;
  };
}
