"use client";

import { queryOptions } from "@tanstack/react-query";
import type { ChipCoin, CoinRange } from "@/server/coins/coinRange";
import { COIN_WORDS, type CoinRangeView } from "../coinRange";
import { SHOWN_FOR } from "./client";

/** A read that may answer differently in a minute (the limit, CoinGecko down): thrown, so a held answer stays. */
class CoinReadFailed extends Error {
  constructor(readonly words: string) {
    super(words);
  }
}

export async function getTrendingCoins(): Promise<ChipCoin[]> {
  const res = await fetch("/api/coins/trending");
  if (!res.ok) throw new Error(`trending coins answered ${res.status}`);
  const body = (await res.json()) as { coins?: ChipCoin[] };
  return Array.isArray(body.coins) ? body.coins : [];
}

/** CoinGecko's answer for the coin; an address that is not one is a definite answer too. */
export async function getCoinRange(mint: string): Promise<CoinRangeView> {
  let res: Response;
  try {
    res = await fetch(`/api/coins/${encodeURIComponent(mint)}/range`);
  } catch {
    throw new CoinReadFailed(COIN_WORDS.unavailable);
  }
  const body = (await res.json().catch(() => ({}))) as Partial<CoinRange> & { error?: string };
  if (res.ok && typeof body.state === "string") return body as CoinRange;
  if (res.status === 400) return { state: "failed", words: body.error ?? COIN_WORDS.notAddress };
  throw new CoinReadFailed(body.error ?? COIN_WORDS.unavailable);
}

/** Cache each trending coin's range alongside the list. */
export const trendingCoinsRead = () =>
  queryOptions({
    queryKey: ["coins", "trending"],
    queryFn: async ({ client }) => {
      const coins = await getTrendingCoins();
      for (const coin of coins) client.setQueryData(coinRangeRead(coin.mint).queryKey, coin.range);
      return coins;
    },
    staleTime: SHOWN_FOR.coinTrending,
  });

/** One coin's three-day holds over its last 30 days. */
export const coinRangeRead = (mint: string) =>
  queryOptions({
    queryKey: ["coin", mint, "range"],
    queryFn: () => getCoinRange(mint),
    staleTime: SHOWN_FOR.coinRange,
    retry: false,
  });
