"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import { NETWORK } from "../config";
import { readLogoAccent } from "../tokenAccent";
import type { FindReport, TokenIdentity, TokenNames, TokenPacksReport } from "../tokenPack/token";
import { SHOWN_FOR } from "./client";

/** The server's refusal, in its own words: `code` says whether to retry (`PRICES_UNAVAILABLE`, `TOO_MANY`) or not. */
export class TokenReadError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** What the token is called, when the server knows it but refuses it (`NO_PRICE`). */
    readonly token?: TokenNames,
  ) {
    super(message);
  }
}

async function read<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const body = (await res.json().catch(() => ({}))) as { code?: string; error?: string; token?: TokenNames };
  if (!res.ok)
    throw new TokenReadError(
      res.status,
      body.code ?? "FAILED",
      body.error ?? "This can't be read right now. Try again.",
      body.token,
    );
  return body as T;
}

export const getTokenPacks = (mint: string) =>
  read<TokenPacksReport>(`/api/tokens/${encodeURIComponent(mint)}/packs`);

export const getFoundTokens = (query: string) =>
  read<FindReport>(`/api/tokens/find?q=${encodeURIComponent(query)}`);

/** A refused mint needs a different choice. An outage or rate limit can recover while checkout stays open. */
export function canRetryTokenRead(error: unknown) {
  return !(error instanceof TokenReadError) || error.status === 429 || error.status >= 500;
}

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
      if (state.fetchStatus !== "idle") return false;
      if (state.error) return canRetryTokenRead(state.error) ? SHOWN_FOR.tokenPacks : false;
      if (!state.data) return false;
      const expires = state.data.checkedAt + SHOWN_FOR.tokenPacks;
      // Back off when the server itself returns expired data. A fresh report can expire
      // during a comparison refresh, in which case the next check is due immediately.
      if (
        state.data.checkingRoutes ||
        (!state.data.packs.length && state.data.problem) ||
        expires <= state.dataUpdatedAt
      )
        return SHOWN_FOR.tokenPackRetry;
      return Math.max(1, Math.min(SHOWN_FOR.tokenPacks, expires - Date.now()));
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

type Outcome = { usdc: string; units: string | null };
type Comparison = {
  at: number;
  prices: Record<"direct" | "low" | "typical" | "high", Outcome> & {
    chance?: { better: number; equal: number; worse: number };
  };
};
export function currentComparison(
  value: { at: number; prices: { direct: Outcome } & Partial<Record<"low" | "typical" | "high", Outcome>> },
  price: number,
  now: number,
  aboveUsdc?: string,
) {
  if (aboveUsdc !== undefined) {
    const limit = BigInt(aboveUsdc);
    for (const key of ["direct", "low", "typical", "high"] as const) {
      const row = value.prices[key];
      if (row?.units && BigInt(row.usdc) > limit) return false;
    }
  }
  return (
    now - value.at < SHOWN_FOR.tokenPacks && value.prices.direct.usdc === String(Math.round(price * 1e6))
  );
}
export const comparisonRead = (mint: string, code: string, price: number, aboveUsdc?: string) =>
  queryOptions({
    queryKey: ["token", mint, "compare", code, price, aboveUsdc],
    queryFn: () =>
      read<Comparison>(`/api/tokens/${encodeURIComponent(mint)}/packs?compare=${encodeURIComponent(code)}`),
    staleTime: SHOWN_FOR.tokenPacks,
    retry: false,
    refetchInterval: ({ state }) =>
      state.data && !state.error
        ? Math.max(1000, state.data.at + SHOWN_FOR.tokenPacks - Date.now())
        : SHOWN_FOR.tokenPacks,
  });
export function useComparison(mint: string, code: string, price: number, aboveUsdc?: string) {
  const query = useQuery(comparisonRead(mint, code, price, aboveUsdc));
  return {
    ...query,
    // An expired comparison, timed on screen, stays drawn while it is asked again; one for another price never does.
    data:
      query.data &&
      (currentComparison(query.data, price, Date.now(), aboveUsdc) ||
        (query.isFetching && currentComparison(query.data, price, query.data.at, aboveUsdc)))
        ? query.data
        : undefined,
  };
}

export const discoveryRead = () =>
  queryOptions({
    queryKey: ["token-discovery", NETWORK],
    queryFn: () => read<{ mostOpened: { mint: string; count: number }[] }>("/api/checkout/discovery"),
    staleTime: SHOWN_FOR.mostOpened,
  });

/** Automatic pages have no creator revision. Identity never depends on a wallet or a swap quote. */
export function mintIdentityRead(mint: string) {
  return queryOptions({
    queryKey: ["token-identity", NETWORK, mint, "automatic"],
    queryFn: async () => {
      const identity = await read<TokenIdentity>(`/api/tokens/${encodeURIComponent(mint)}`);
      if (identity.mint !== mint || identity.network !== "mainnet")
        throw new TokenReadError(503, "MISMATCH", "The token details did not match this mint. Try again.");
      return identity;
    },
    staleTime: SHOWN_FOR.tokenAppearance,
    retry: false,
  });
}

/** The accent a token's page takes from its logo: a logo's pixels never change, so it is read once a visit. */
export const logoAccentRead = (image: string | undefined) =>
  queryOptions({
    queryKey: ["token-logo-accent", image ?? null],
    queryFn: () => readLogoAccent(image),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
