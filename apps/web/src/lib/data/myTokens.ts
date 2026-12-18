"use client";

import { useQuery } from "@tanstack/react-query";
import { type HeldToken, myTokens } from "../tokenPack/held";
import { claimedTokensRead } from "./tokenPacks";
import { heldTokensRead } from "./tokenVerdicts";

/** What My tokens draws: a request to connect, a wait, a failure that can be read again, or the wallet's rows. */
export type MyTokens =
  | { kind: "connect" }
  | { kind: "reading" }
  | { kind: "failed"; retrying: boolean; retry: () => void }
  /** No rows: the wallet holds nothing My tokens lists. `more` counts the held tokens past the rows shown. */
  | { kind: "rows"; tokens: HeldToken[]; more: number };

/**
 * The connected wallet's tokens for My tokens. Each wallet has its own read, so another wallet's rows are never drawn
 * for this one. The published pages only order the rows: when they can't be read the rows go by the dollars held.
 */
export function useMyTokens(wallet: string | undefined, restoring = false): MyTokens {
  const locale = typeof navigator === "undefined" ? "en-US" : navigator.language || "en-US";
  const held = useQuery({ ...heldTokensRead(wallet ?? "", locale), enabled: Boolean(wallet) });
  const pages = useQuery(claimedTokensRead());
  if (!wallet) return restoring ? { kind: "reading" } : { kind: "connect" };
  if (held.data) {
    if (pages.isPending) return { kind: "reading" };
    const published = new Set((pages.data ?? []).filter((t) => t.claimed).map((t) => t.mint));
    const rows = myTokens(held.data.tokens, published);
    return { kind: "rows", tokens: rows.tokens, more: rows.more + held.data.notRead };
  }
  if (held.isError) return { kind: "failed", retrying: held.isFetching, retry: () => void held.refetch() };
  return { kind: "reading" };
}
