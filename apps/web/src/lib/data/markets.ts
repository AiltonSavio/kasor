"use client";

import { type QueryClient, queryOptions, skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { NETWORK } from "../config";
import type { MarketHistory } from "../pm/history";
import type { Market } from "../pm/market";
import { isWorldAddress } from "../pm/outside";
import type { Results } from "../pm/worldBets";
import { fetchPredictFeed } from "../predict/client";
import { preloadScreen, type Screens } from "../preload";
import { marketPath } from "../routes";
import { SHOWN_FOR } from "./client";
import { shownFromSavedCopy } from "./savedVisit";

export type MarketFeed = { markets: Market[]; closed?: string[] };

/** One market as its screen draws it. */
export type MarketState =
  | { kind: "loading" }
  | { kind: "open"; market: Market }
  | { kind: "closed"; market: Market }
  | { kind: "missing" }
  | { kind: "failed" };
type MarketAnswer = Extract<MarketState, { kind: "open" | "closed" | "missing" }>;

async function json<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return (await res.json()) as T;
}

export const jupiterEventsRead = () =>
  queryOptions({
    queryKey: ["jupiter-events"],
    queryFn: () => fetchPredictFeed(),
    staleTime: SHOWN_FOR.jupiterEvents,
    refetchInterval: SHOWN_FOR.jupiterEvents,
  });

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
  const client = useQueryClient();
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
    /** The list is the one saved on the last visit, shown while this visit's read runs: not one to quote a bet on. */
    saved: !fixture && shownFromSavedCopy(client, marketListRead().queryKey),
    failed: own.isError,
    retry: () => void own.refetch(),
  };
}

/** The results of the World preview markets these ids name, once each is decided. */
export const worldResultsRead = (ids: readonly string[]) =>
  queryOptions({
    queryKey: ["world-results", ...ids],
    queryFn: async () =>
      (await json<{ results: Results }>(`/api/pm/world?ids=${encodeURIComponent(ids.join(","))}`)).results,
    enabled: NETWORK === "devnet" && ids.length > 0,
    staleTime: SHOWN_FOR.worldResults,
    refetchInterval: (query) =>
      ids.every((id) => query.state.data?.[id] !== undefined && query.state.data[id] !== null)
        ? false
        : SHOWN_FOR.worldResults,
  });

/** One market. Read again while it can still change: open, or closed with no result yet. */
export const marketRead = (address: string) =>
  queryOptions({
    queryKey: ["market", address],
    queryFn: async (): Promise<MarketAnswer> => {
      const res = await fetch(`/api/pm/markets/${encodeURIComponent(address)}`, { cache: "no-store" });
      if (res.status === 404) return { kind: "missing" };
      if (!res.ok) throw new Error(`the market answered ${res.status}`);
      const body: { market: Market; open: boolean } = await res.json();
      return { kind: body.open ? "open" : "closed", market: body.market };
    },
    staleTime: SHOWN_FOR.markets,
    refetchInterval: (query) => {
      const held = query.state.data;
      const final = held && (held.kind === "missing" || (held.kind === "closed" && held.market.winner !== 0));
      return final ? false : SHOWN_FOR.markets;
    },
  });

/** A market's chart, statistics and activity: `live` while the market is open, when it is read again on its lifetime. */
export const marketHistoryRead = (address: string | undefined, { live = false } = {}) =>
  queryOptions({
    queryKey: ["market", address ?? "", "history"],
    queryFn: address
      ? () => json<MarketHistory>(`/api/pm/markets/${encodeURIComponent(address)}/history`)
      : skipToken,
    staleTime: SHOWN_FOR.marketHistory,
    refetchInterval: live ? SHOWN_FOR.marketHistory : false,
  });

/**
 * The market as a list read on this visit holds it, open, to draw while its own read is on its way. A list saved on
 * the last visit is not used: the screen would offer a bet on its old prices.
 */
function listed(client: QueryClient, address: string): MarketAnswer | undefined {
  const read = <T>(key: readonly unknown[]) =>
    shownFromSavedCopy(client, key) ? undefined : client.getQueryData<T>(key);
  const market =
    read<MarketFeed>(marketListRead().queryKey)?.markets.find((m) => m.market === address) ??
    read<Market[]>(worldMarketsRead().queryKey)?.find((m) => m.market === address);
  return market && { kind: "open", market };
}

export function useMarket(address: string): { state: MarketState; retry: () => void } {
  const client = useQueryClient();
  const read = useQuery({ ...marketRead(address), placeholderData: () => listed(client, address) });
  const state: MarketState = read.data ?? (read.isError ? { kind: "failed" } : { kind: "loading" });
  return { state, retry: () => void read.refetch() };
}

/** The history, read again while the market is open; nothing for no address. */
export function useMarketHistory(address: string | undefined, open: boolean): MarketHistory | undefined {
  return useQuery(marketHistoryRead(address, { live: open })).data;
}

/** After a bet or a claim on this market: it, its history and the list are read again now. */
export function marketChanged(client: QueryClient, address: string) {
  return Promise.all([
    client.invalidateQueries({ queryKey: marketRead(address).queryKey }),
    client.invalidateQueries({ queryKey: marketListRead().queryKey }),
  ]);
}

/** A market's screen, the market and its history (`lib/preload.ts`). A World preview market has neither read of its own. */
export function preloadMarket(client: QueryClient, screens: Screens, address: string) {
  preloadScreen(screens, marketPath(address));
  if (isWorldAddress(address)) return;
  void client.prefetchQuery(marketRead(address));
  void client.prefetchQuery(marketHistoryRead(address));
}
