"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import { playerCurrency } from "../localMoney";
import { type HeldToken, type HeldTokens, myTokens } from "../tokenPack/held";
import { SHOWN_FOR, walletRead } from "./client";
import { claimedTokensRead } from "./tokenPacks";
import { UNREADABLE } from "./tokenVerdicts";

/** The tokens this wallet holds, for My tokens: a public read of its balances, so nothing is signed for it. */
export const heldTokensRead = (wallet: string, locale: string) =>
  queryOptions({
    queryKey: walletRead(wallet, "held-tokens", locale),
    retry: false,
    staleTime: SHOWN_FOR.heldTokens,
    queryFn: async ({ signal }) => {
      const q = new URLSearchParams({ wallet, locale, currency: playerCurrency(locale), view: "held" });
      const res = await fetch(`/api/tokens/verdicts?${q}`, { cache: "no-store", signal });
      const body: HeldTokens = await res.json();
      if (!res.ok || body.wallet !== wallet || !Array.isArray(body.tokens)) throw new Error(UNREADABLE);
      return body;
    },
  });

/** What My tokens draws: a request to connect, a wait, a failure that can be read again, or the wallet's rows. */
export type MyTokens =
  | { kind: "connect" }
  | { kind: "reading" }
  | { kind: "failed"; retrying: boolean; retry: () => void }
  /** `more` counts the held tokens past the rows shown, `dust` the ones worth too little to be a row. */
  | { kind: "rows"; tokens: HeldToken[]; more: number; dust: number };

/**
 * One wallet's tokens for My tokens. Each wallet has its own read, so another wallet's rows are never drawn for this
 * one. The published pages only order the rows: when they can't be read the rows go by the dollars held.
 */
export function useMyTokens(wallet: string | undefined): MyTokens {
  const locale = typeof navigator === "undefined" ? "en-US" : navigator.language || "en-US";
  const held = useQuery({ ...heldTokensRead(wallet ?? "", locale), enabled: Boolean(wallet) });
  const pages = useQuery(claimedTokensRead());
  if (!wallet) return { kind: "connect" };
  if (held.data) {
    if (pages.isPending) return { kind: "reading" };
    const published = new Set((pages.data ?? []).filter((t) => t.claimed).map((t) => t.mint));
    const rows = myTokens(held.data.tokens, published);
    return { kind: "rows", tokens: rows.tokens, more: rows.more + held.data.notRead, dust: rows.dust };
  }
  if (held.isError) return { kind: "failed", retrying: held.isFetching, retry: () => void held.refetch() };
  return { kind: "reading" };
}
