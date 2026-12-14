"use client";

import { queryOptions, skipToken, useQuery } from "@tanstack/react-query";
import type { CardOrigin } from "../checkout/session";
import { KASOR_RIBBON, type Ribbon, ribbonOf } from "../ribbon";
import { SHOWN_FOR } from "./client";
import { tokenTickerRead } from "./tokenTicker";

async function readJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return (await res.json()) as T;
}

/** The checkout a Card was bought through, for any viewer: null from Kasor's own Packs, `token` null for USDC. */
export const getCardOrigin = async (card: string) =>
  (await readJson<{ origin: CardOrigin | null }>(`/api/checkout/cards/${encodeURIComponent(card)}`)).origin;

/** How often, and how many times, a record that names no checkout is asked again. */
const UNNAMED_AGAIN = { everyMs: 10_000, reads: 6 };

/**
 * The record names a Card only once its delivery is finalized, so an answer of none may be a Card ripped seconds ago:
 * it is never kept as fresh, and is asked again every 10 s for its first minute while a screen shows it.
 */
export const cardOriginRead = (card: string | undefined) =>
  queryOptions({
    queryKey: ["card", card ?? "", "origin"],
    queryFn: card ? () => getCardOrigin(card) : skipToken,
    staleTime: (q) => (q.state.data === null ? 0 : SHOWN_FOR.cardOrigin),
    refetchInterval: (q) =>
      q.state.data === null && q.state.dataUpdateCount < UNNAMED_AGAIN.reads ? UNNAMED_AGAIN.everyMs : false,
  });

/**
 * Where a ribbon learns its Destination token: a Card whose checkout is read here, or the token's mint a screen already
 * knows (null: none, so Kasor's wordmark; undefined: still being read).
 */
export type RibbonFrom = { card: string } | { destination: string | null | undefined };

/**
 * What the ribbon carries: the token it is given or the Card was bought for, else Kasor's wordmark. Undefined while
 * that is still being read; a read that fails gives the wordmark until a later read of the price lands.
 */
export function useRibbon(from: RibbonFrom): Ribbon | undefined {
  const card = "card" in from ? from.card : undefined;
  const origin = useQuery(cardOriginRead(card));
  const token =
    "destination" in from ? from.destination : origin.isPending ? undefined : (origin.data?.token ?? null);
  const ticker = useQuery(tokenTickerRead(token ?? undefined));
  if (token === undefined) return undefined;
  if (token === null) return KASOR_RIBBON;
  if (ticker.data) return ribbonOf(ticker.data);
  return ticker.isError ? KASOR_RIBBON : undefined;
}
