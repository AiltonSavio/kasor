"use client";
// The splits filling on a pack (ticket 77), read again every ten seconds while the split screen is open, with the time of the
// last read: the panel's offer and the Splits filling rows share one read.
import { useEffect, useState } from "react";
import { getFillingSplits } from "./client";
import type { SplitSummary } from "./types";

const FILLING_EVERY_MS = 10_000;

export function useFillingSplits(code: string): { filling: SplitSummary[]; now: number } {
  const [read, setRead] = useState<{ filling: SplitSummary[]; now: number }>(() => ({
    filling: [],
    now: Math.floor(Date.now() / 1000),
  }));
  useEffect(() => {
    let live = true;
    const once = () =>
      getFillingSplits(code).then(
        (filling) => live && setRead({ filling, now: Math.floor(Date.now() / 1000) }),
        () => undefined,
      );
    void once();
    const timer = setInterval(once, FILLING_EVERY_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [code]);
  return read;
}
