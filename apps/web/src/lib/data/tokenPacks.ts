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
    // A server cache hit may have only seconds left. Never renew its lifetime on arrival.
    staleTime: ({ state }) =>
      Math.max(
        0,
        Math.min(
          SHOWN_FOR.tokenPacks,
          (state.data?.checkedAt ?? 0) + SHOWN_FOR.tokenPacks - state.dataUpdatedAt,
        ),
      ),
    refetchInterval: ({ state }) => {
      if (state.error || !state.data) return false;
      if (state.data.checkingRoutes || (!state.data.packs.length && state.data.problem))
        return SHOWN_FOR.tokenPackRetry;
      return Math.max(
        SHOWN_FOR.tokenPackRetry,
        Math.min(SHOWN_FOR.tokenPacks, state.data.checkedAt + SHOWN_FOR.tokenPacks - Date.now()),
      );
    },
    retry: (count, error) => count < 1 && !(error instanceof TokenReadError && error.status < 500),
  });

/** The tokens CoinGecko finds for the words, on any network. */
export const tokenFindRead = (query: string) =>
  queryOptions({
    queryKey: ["token-find", query.trim()],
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
