"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type { FindReport, TokenPacksReport } from "../tokenPack/token";
import { SHOWN_FOR } from "./client";

/** The server's refusal, in its own words: `code` says whether to retry (`PRICES_UNAVAILABLE`, `TOO_MANY`) or not. */
export class TokenReadError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function read<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const body = (await res.json().catch(() => ({}))) as { code?: string; error?: string };
  if (!res.ok)
    throw new TokenReadError(
      res.status,
      body.code ?? "FAILED",
      body.error ?? "This can't be read right now. Try again.",
    );
  return body as T;
}

export const getTokenPacks = (mint: string) =>
  read<TokenPacksReport>(`/api/tokens/${encodeURIComponent(mint)}/packs`);

export const getFoundTokens = (query: string) =>
  read<FindReport>(`/api/tokens/find?q=${encodeURIComponent(query)}`);

/** The Packs a Player could open for one token, each judged. */
export const tokenPacksRead = (mint: string) =>
  queryOptions({
    queryKey: ["token", mint, "packs"],
    queryFn: () => getTokenPacks(mint),
    staleTime: SHOWN_FOR.tokenPacks,
    retry: (count, error) => count < 1 && !(error instanceof TokenReadError && error.status < 500),
  });

/** The tokens CoinGecko finds for the words, on any network. */
export const tokenFindRead = (query: string) =>
  queryOptions({
    queryKey: ["token-find", query.trim().toLowerCase()],
    queryFn: () => getFoundTokens(query),
    staleTime: SHOWN_FOR.tokenFind,
    retry: false,
  });

export function useTokenPacks(mint: string) {
  return useQuery(tokenPacksRead(mint));
}

export function useFoundTokens(query: string) {
  return useQuery({ ...tokenFindRead(query), enabled: query.trim().length > 0 });
}

type Outcome = { usdc: string; units: string | null };
type Comparison = {
  at: number;
  prices: Record<"direct" | "low" | "typical" | "high", Outcome> & {
    chance?: { better: number; equal: number; worse: number };
  };
};
export const comparisonRead = (mint: string, code: string) =>
  queryOptions({
    queryKey: ["token", mint, "compare", code],
    queryFn: () =>
      read<Comparison>(`/api/tokens/${encodeURIComponent(mint)}/packs?compare=${encodeURIComponent(code)}`),
    staleTime: SHOWN_FOR.tokenPacks,
    retry: false,
    refetchInterval: SHOWN_FOR.tokenPacks,
  });
export function useComparison(mint: string, code: string) {
  return useQuery(comparisonRead(mint, code));
}
