"use client";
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
