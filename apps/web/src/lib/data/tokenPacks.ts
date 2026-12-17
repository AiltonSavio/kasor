"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import { NETWORK } from "../config";
import { readLogoAccent } from "../tokenAccent";
import { CLAIMED_TOKENS_API, type ClaimedList, type ClaimedToken } from "../tokenPack/claimed";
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

/** A token, its price and the Packs on sale for it. */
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
      // Back off when the server itself returns expired data.
      if (expires <= state.dataUpdatedAt) return SHOWN_FOR.tokenPackRetry;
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

/** The tokens whose owner claimed a page on Kasor, with their prices and the pages' figures. */
export const claimedTokensRead = () =>
  queryOptions({
    queryKey: ["tokens", "claimed"],
    queryFn: async (): Promise<ClaimedToken[]> => {
      const body = await read<Partial<ClaimedList>>(CLAIMED_TOKENS_API);
      if (!Array.isArray(body.tokens)) throw new Error("The list of tokens answered without tokens");
      return body.tokens;
    },
    staleTime: SHOWN_FOR.claimedTokens,
  });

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

/** The accent a token's page takes from its logo. */
export const logoAccentRead = (image: string | undefined) =>
  queryOptions({
    queryKey: ["token-logo-accent", image ?? null],
    queryFn: () => readLogoAccent(image),
    staleTime: SHOWN_FOR.logoAccent,
    retry: false,
  });
