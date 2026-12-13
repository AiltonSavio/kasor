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

export const cardOriginRead = (card: string | undefined) =>
  queryOptions({
    queryKey: ["card", card ?? "", "origin"],
    queryFn: card ? () => getCardOrigin(card) : skipToken,
    staleTime: SHOWN_FOR.cardOrigin,
  });

/**
 * What the ribbon carries: the Destination token a rip was started for (`destination`), else the one the Card was
 * bought for, else Kasor's wordmark. Undefined while that is still being read; a read that fails gives the wordmark.
 */
export function useRibbon({
  card,
  destination,
}: {
  card?: string;
  destination?: string;
}): Ribbon | undefined {
  const origin = useQuery(cardOriginRead(destination ? undefined : card));
  const mint = destination ?? origin.data?.token ?? undefined;
  const ticker = useQuery(tokenTickerRead(mint));
  if (!destination && card && origin.isPending) return undefined;
  if (!mint) return KASOR_RIBBON;
  if (ticker.data) return ribbonOf(ticker.data);
  return ticker.isError ? KASOR_RIBBON : undefined;
}
