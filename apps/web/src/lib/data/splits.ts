"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { getFillingSplits, getSplit } from "../packSplit/reads";
import type { QuestionPrices, SplitSummary } from "../packSplit/types";
import { splitMissing } from "../packSplit/view";
import type { SplitContext } from "../tokenPack/community";
import { SHOWN_FOR, walletRead } from "./client";

/** A pack's Pack Splits still taking seats. */
export const fillingSplitsRead = (code: string) =>
  queryOptions({
    queryKey: ["splits", code, "filling"],
    queryFn: () => getFillingSplits(code),
    staleTime: SHOWN_FOR.fillingSplits,
    refetchInterval: SHOWN_FOR.fillingSplits,
  });

/** The filling splits, none until read, and the time (in seconds) they were read at. A failed read keeps the held list. */
export function useFillingSplits(code: string): { filling: SplitSummary[]; now: number } {
  const read = useQuery(fillingSplitsRead(code));
  return { filling: read.data ?? [], now: Math.floor((read.dataUpdatedAt || Date.now()) / 1000) };
}

/** One Pack Split; none when it is not (or not yet) found. */
export const splitRead = (address: string) =>
  queryOptions({
    queryKey: ["split", address],
    queryFn: async () => (await getSplit(address)) ?? null,
    staleTime: SHOWN_FOR.split,
  });

/**
 * A split's page: its split, read again on its lifetime until `ended` says it is over, and the time (seconds) it was
 * read at. A split just opened may not be found for a moment: until then it is still being read, not missing.
 */
export function useSplit(
  address: string,
  { ended }: { ended: (split: SplitSummary, now: number) => boolean },
) {
  const [opened] = useState(() => Date.now());
  const read = useQuery({
    ...splitRead(address),
    refetchInterval: (query) => {
      const held = query.state.data;
      return held && ended(held, Math.floor(query.state.dataUpdatedAt / 1000)) ? false : SHOWN_FOR.split;
    },
  });
  // A split found once stays shown through a later empty read while a new split may still be settling.
  const found = useRef<SplitSummary | undefined>(undefined);
  if (read.data) found.current = read.data;
  const missing = read.data === null && splitMissing(Date.now() - opened) === "missing";
  const split = read.data ?? (missing ? null : found.current);
  return { split, now: Math.floor((read.dataUpdatedAt || Date.now()) / 1000), refresh: () => read.refetch() };
}

export function useTokenSplit(context: SplitContext, machine: string, player?: string) {
  const read = useQuery({
    queryKey: walletRead(player ?? "", "token-split", context, machine),
    queryFn: async ({ signal }): Promise<QuestionPrices[]> => {
      const response = await fetch("/api/split/open", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ context, machine, player, preview: true }),
        signal,
        cache: "no-store",
      });
      if (!response.ok) return [];
      const body = await response.json();
      return body.ok ? body.questions : [];
    },
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchInterval: SHOWN_FOR.fillingSplits,
  });
  return read.isError ? [] : read.data;
}
