"use client";
import { useQuery } from "@tanstack/react-query";
import { NETWORK } from "../config";
import { gamesFor, type ModePolicy, modePolicy, type PageRead, splitQuery } from "../games/availability";
import { SHOWN_FOR } from "./client";
import { splitPricesRead } from "./packPages";
import { usePackList } from "./packs";

export function useGames(
  selected: string,
  page: PageRead,
  {
    visible,
    policy = modePolicy,
    stale = false,
  }: { visible?: boolean; policy?: ModePolicy; stale?: boolean } = {},
) {
  const catalog = usePackList(undefined, { live: visible === undefined });
  const listed = catalog.packs?.some((p) => p.code === selected);
  const prices = useQuery({
    ...splitPricesRead(
      visible !== false && listed && splitQuery(NETWORK, page, selected) ? selected : undefined,
    ),
    refetchInterval: SHOWN_FOR.splitPrices,
  });
  return {
    catalog,
    retryPrices: prices.refetch,
    games: gamesFor({
      network: NETWORK,
      selected,
      page,
      catalog: catalog.packs ?? [],
      stale: stale || catalog.stale,
      questions: prices.isError ? "failed" : prices.data,
      policy,
    }),
  };
}
