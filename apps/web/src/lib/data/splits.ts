"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import { getFillingSplits } from "../packSplit/reads";
import type { SplitSummary } from "../packSplit/types";
import { SHOWN_FOR } from "./client";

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
