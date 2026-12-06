"use client";
import { useEffect, useRef, useState } from "react";
import { NETWORK } from "@/lib/config";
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

const WORLD_EVERY_MS = 30_000;

/** The World preview's open markets: only on devnet, and a failed read leaves the list as it was. */
function useWorldMarkets(on: boolean): Market[] {
  const [markets, setMarkets] = useState<Market[]>([]);
  useEffect(() => {
    if (!on || NETWORK !== "devnet") return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const res = await fetch("/api/pm/world", { signal: controller.signal, cache: "no-store" });
        if (res.ok) {
          const body: { markets: Market[] } = await res.json();
          if (!controller.signal.aborted) setMarkets(body.markets);
        }
      } catch {}
      if (!controller.signal.aborted) timer = setTimeout(read, WORLD_EVERY_MS);
    }
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [on]);
  return markets;
}

/** With `world`, the World preview's markets join Kasor's own, soonest closing first. */
export function useMarkets(fixture?: Market[], options: { world?: boolean } = {}) {
  const world = useWorldMarkets(options.world === true && !fixture);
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
  const joined =
    feed && world.length > 0
      ? { ...feed, markets: [...feed.markets, ...world].sort((a, b) => a.end - b.end) }
      : feed;
  return {
    feed: fixture ? { markets: fixture } : joined,
    failed,
    retry: () => retryNow.current?.(),
  };
}
