"use client";

import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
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
  return {
    packs: read.data,
    /** The list is the one saved on the last visit, shown while this visit's read runs: not one to borrow a price from. */
    saved: readShowsSavedCopy(client, read),
    failed: read.data === undefined && read.isError,
    retry: () => void read.refetch(),
  };
}
