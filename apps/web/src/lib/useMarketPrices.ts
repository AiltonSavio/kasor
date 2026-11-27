"use client";

import { useEffect, useState } from "react";
import { fetchStats } from "./marketStats";
import { MARKET_KEYS } from "./markets";
import type { Quotes } from "./ticker";
import { fetchMarketPrice } from "./trade";

const EVERY_MS = 15_000;

/**
 * Every market's live price and 24-hour change, read from Coinbase now and then every 15 seconds while the caller is on
 * screen. The last known values stay when a read fails. The trade ticket's tiles and the ticker ring both use this, so
 * they cannot disagree.
 */
export function useMarketPrices(): Quotes {
  const [prices, setPrices] = useState<Quotes["prices"]>({});
  const [stats, setStats] = useState<Quotes["stats"]>({});
  useEffect(() => {
    let cancelled = false;
    const read = () => {
      for (const m of MARKET_KEYS) {
        fetchMarketPrice(m).then(
          (p) => !cancelled && setPrices((c) => ({ ...c, [m]: p })),
          () => undefined,
        );
        fetchStats(m).then(
          (s) => s && !cancelled && setStats((c) => ({ ...c, [m]: s })),
          () => undefined,
        );
      }
    };
    read();
    const id = setInterval(read, EVERY_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);
  return { prices, stats };
}
