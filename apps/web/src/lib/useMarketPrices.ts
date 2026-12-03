"use client";

import { useEffect, useState } from "react";
import { fetchStats } from "./marketStats";
import { MARKET_KEYS } from "./markets";
import type { Quotes } from "./ticker";
import { fetchMarketPrice } from "./trade";

const EVERY_MS = 15_000;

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
