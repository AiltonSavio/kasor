"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import { NETWORK } from "../config";
import type { Market } from "../pm/market";
import { SHOWN_FOR } from "./client";

export type MarketFeed = { markets: Market[]; closed?: string[] };

async function json<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return (await res.json()) as T;
}

/** Kasor's own markets, open and recently closed. */
export const marketListRead = () =>
  queryOptions({
    queryKey: ["markets"],
    queryFn: () => json<MarketFeed>("/api/pm/markets"),
    staleTime: SHOWN_FOR.markets,
    refetchInterval: SHOWN_FOR.markets,
  });

/** The World preview's open markets, on devnet only. */
export const worldMarketsRead = () =>
  queryOptions({
    queryKey: ["world-markets"],
    queryFn: async () => (await json<{ markets: Market[] }>("/api/pm/world")).markets,
    enabled: NETWORK === "devnet",
    staleTime: SHOWN_FOR.worldMarkets,
    refetchInterval: SHOWN_FOR.worldMarkets,
  });

/** With `world`, the World preview's markets join Kasor's own, soonest closing first. A failed read keeps the list held. */
export function useMarkets(fixture?: Market[], options: { world?: boolean } = {}) {
  const own = useQuery({ ...marketListRead(), enabled: !fixture });
  const world = useQuery({
    ...worldMarketsRead(),
    enabled: options.world === true && !fixture && NETWORK === "devnet",
  });
  const feed = own.data;
  const extra = world.data ?? [];
  const joined =
    feed && extra.length > 0
      ? { ...feed, markets: [...feed.markets, ...extra].sort((a, b) => a.end - b.end) }
      : feed;
  return {
    feed: fixture ? { markets: fixture } : joined,
    failed: own.isError,
    retry: () => void own.refetch(),
  };
}
