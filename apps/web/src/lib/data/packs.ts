"use client";

import { type QueryClient, queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { Pack } from "../packs";
import { SHOWN_FOR } from "./client";
import { readPacks } from "./readPacks";
import { readShowsSavedCopy } from "./savedVisit";

/** With no list yet, it is asked for again this often. */
const EMPTY_RETRY_MS = 10_000;

export const packListRead = () =>
  queryOptions({
    queryKey: ["packs"],
    queryFn: () => readPacks(),
    staleTime: SHOWN_FOR.packs,
  });

/** A pack's price and stock read afresh through the cache, for a Draw to pay it: never a saved or kept copy. */
export async function freshPackTerms(client: QueryClient, code: string) {
  const [{ packTerms }, list] = await Promise.all([
    import("../ripAgain"),
    client.fetchQuery({ ...packListRead(), staleTime: 0 }),
  ]);
  const listed = list.find((p) => p.code === code);
  return listed && packTerms(listed);
}

/** The list a page arrived with, and when it was built, on this device's clock. */
export type ServedPacks = { packs?: Pack[]; at: number };

/**
 * The pack list. A page's own list fills an empty cache; one the cache already holds is shown as it is. `live` keeps it
 * refreshed while the screen is open (the home and a pack's screens); other screens read it once.
 */
export function usePackList(served?: ServedPacks, { live = false } = {}) {
  const client = useQueryClient();
  const read = useQuery({
    ...packListRead(),
    ...(live
      ? {
          refetchInterval: (query: { state: { data?: Pack[] } }) =>
            query.state.data ? SHOWN_FOR.packs : EMPTY_RETRY_MS,
        }
      : {}),
    ...(served?.packs ? { initialData: served.packs, initialDataUpdatedAt: served.at } : {}),
  });
  const saved = readShowsSavedCopy(client, read);
  const { refetch, isFetching, isError } = read;
  // A list from before this visit (the last visit's, or the one the page was served with) is read again once here,
  // since a screen that borrows a pack's price waits for it; a read that fails is reported, not retried on its own.
  useEffect(() => {
    if (saved && !isFetching && !isError) void refetch();
  }, [saved, isFetching, isError, refetch]);
  return {
    packs: read.data,
    dataUpdatedAt: read.dataUpdatedAt,
    stale: saved || isError,
    isFetching,
    isFetchedAfterMount: read.isFetchedAfterMount,
    /** The list is from before this visit, shown while this visit's read runs: not one to borrow a price from. */
    saved,
    failed: read.data === undefined && isError,
    /** This visit's read failed while a list from before it is shown. */
    freshFailed: saved && isError,
    retry: () => void refetch(),
  };
}
