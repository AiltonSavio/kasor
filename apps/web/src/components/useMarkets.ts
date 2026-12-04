"use client";
import { useEffect, useRef, useState } from "react";
import type { Market } from "@/lib/pm/market";

type Feed = { markets: Market[]; closed?: string[] };

export function useSecondTick(live: boolean) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [live]);
}

export function useMarkets(fixture?: Market[]) {
  const [feed, setFeed] = useState<Feed>();
  const [failed, setFailed] = useState(false);
  const retryNow = useRef<() => void>(undefined);
  useEffect(() => {
    if (fixture) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let reading = false;
    async function refresh() {
      if (reading) return;
      reading = true;
      clearTimeout(timer);
      try {
        const res = await fetch("/api/pm/markets", { signal: controller.signal, cache: "no-store" });
        if (!res.ok) throw new Error();
        const data: Feed = await res.json();
        if (!controller.signal.aborted) {
          setFeed(data);
          setFailed(false);
        }
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        reading = false;
        if (!controller.signal.aborted) timer = setTimeout(refresh, 10_000);
      }
    }
    retryNow.current = () => {
      void refresh();
    };
    void refresh();
    return () => {
      retryNow.current = undefined;
      controller.abort();
      clearTimeout(timer);
    };
  }, [fixture]);
  return {
    feed: fixture ? { markets: fixture } : feed,
    failed,
    retry: () => retryNow.current?.(),
  };
}
