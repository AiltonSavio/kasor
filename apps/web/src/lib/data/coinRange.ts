"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type { ChipCoin, CoinRange } from "@/server/packOrPump/coinRange";
import type { TokenVerdict, VerdictsReport } from "@/server/tokenVerdicts";
import { COIN_WORDS, type CoinRangeView } from "../packOrPump";
import { payingCoin } from "../tokenPay";
import { SHOWN_FOR, walletRead } from "./client";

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

/** The coins trending on Solana that can be measured, for Pack or Pump's chips; each chip's range joins the cache. */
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

/** Undefined while read; no chips when the list cannot be read (the address field still works). */
export function useTrendingCoins(active = true): ChipCoin[] | undefined {
  const read = useQuery({ ...trendingCoinsRead(), enabled: active });
  return read.data ?? (read.isError ? [] : undefined);
}

/** Undefined with no coin chosen, or while it is read; a refused read with nothing held says why. */
export function useCoinRange(mint: string | undefined): CoinRangeView | undefined {
  const read = useQuery({ ...coinRangeRead(mint ?? ""), enabled: mint !== undefined });
  if (mint === undefined) return undefined;
  if (read.data) return read.data;
  if (read.isError)
    return {
      state: "failed",
      words: read.error instanceof CoinReadFailed ? read.error.words : COIN_WORDS.unavailable,
    };
  return undefined;
}

/** Whether the wallet holds the compared coin and it can pay the whole pack (mainnet only: the verdicts read mainnet). */
export async function getCoinPay(wallet: string, mint: string, due: bigint): Promise<TokenVerdict | null> {
  const q = new URLSearchParams({
    wallet,
    due: due.toString(),
    currency: "usd",
    locale: "en-US",
    cover: "whole",
  });
  const res = await fetch(`/api/tokens/verdicts?${q}`);
  if (!res.ok) throw new Error(`token verdicts answered ${res.status}`);
  return payingCoin((await res.json()) as VerdictsReport, mint) ?? null;
}

export const coinPayRead = (wallet: string, mint: string, due: bigint) =>
  queryOptions({
    queryKey: walletRead(wallet, "coin-pay", mint, due.toString()),
    queryFn: () => getCoinPay(wallet, mint, due),
    staleTime: SHOWN_FOR.coinPay,
  });

/** The compared coin's verdict when it can pay the pack, else undefined (also while read, or with nothing to ask). */
export function useCoinPay(
  ask: { wallet: string; mint: string; due: bigint } | undefined,
): TokenVerdict | undefined {
  const read = useQuery({
    ...coinPayRead(ask?.wallet ?? "", ask?.mint ?? "", ask?.due ?? 0n),
    enabled: ask !== undefined,
  });
  return ask ? (read.data ?? undefined) : undefined;
}
