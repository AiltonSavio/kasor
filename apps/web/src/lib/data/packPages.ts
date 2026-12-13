"use client";

import { infiniteQueryOptions, type QueryClient, queryOptions, useQuery } from "@tanstack/react-query";
import { getSplitPrices } from "../packSplit/reads";
import type { QuestionPrices } from "../packSplit/types";
import { preloadScreen, type Screens } from "../preload";
import { packPath } from "../routes";
import { SHOWN_FOR } from "./client";
import { fillingSplitsRead } from "./splits";

export type PackCardItem = {
  address: string;
  name: string;
  fullName?: string;
  image?: string;
  insuredValue?: number;
  tier?: string;
  at?: string;
};
export type PackCardPage = { items: PackCardItem[]; nextCursor?: string };
export type PackView = "cards" | "pulls";

/** A pack's Cards or its latest pulls, a page at a time. The pack screen's grid and its Split card share the first page. */
export const packPagesRead = (code: string, view: PackView) =>
  infiniteQueryOptions({
    queryKey: ["pack", code, view],
    queryFn: async ({ pageParam }): Promise<PackCardPage> => {
      const qs = new URLSearchParams({ view });
      if (pageParam) qs.set("cursor", pageParam);
      const res = await fetch(`/api/packs/${encodeURIComponent(code)}?${qs}`, { cache: "no-cache" });
      if (!res.ok) throw new Error(`pack page answered ${res.status}`);
      return (await res.json()) as PackCardPage;
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor,
    staleTime: SHOWN_FOR.packPage,
  });

/** The photo of a pack's first listed Card, for the finder's decoration: a miss draws nothing. */
export const packTopCardRead = (code: string) =>
  queryOptions({
    queryKey: ["pack", code, "top-card"],
    queryFn: async (): Promise<string | null> => {
      const res = await fetch(`/api/packs/${encodeURIComponent(code)}?view=cards`, { cache: "no-cache" });
      if (!res.ok) throw new Error(`pack page answered ${res.status}`);
      const page = (await res.json()) as PackCardPage;
      return page.items.find((item) => item.image)?.image ?? null;
    },
    staleTime: SHOWN_FOR.packPage,
    retry: false,
  });

/** A pack's Pack Split questions with their prices. */
export const splitPricesRead = (code: string | undefined) =>
  queryOptions({
    queryKey: ["split-prices", code],
    queryFn: (): Promise<QuestionPrices[]> => getSplitPrices(code ?? ""),
    enabled: code !== undefined,
    staleTime: SHOWN_FOR.splitPrices,
  });

/** Undefined while read; a pack whose prices could not be read offers none, and is asked again when next shown. */
export function useSplitQuestions(code: string | undefined): QuestionPrices[] | undefined {
  const read = useQuery(splitPricesRead(code));
  return read.data ?? (read.isError ? [] : undefined);
}

/** A pack's screen, the first page of its Cards and its Pack Split prices and filling splits (`lib/preload.ts`). */
export function preloadPack(client: QueryClient, screens: Screens, code: string) {
  preloadScreen(screens, packPath(code));
  void client.prefetchInfiniteQuery(packPagesRead(code, "cards"));
  void client.prefetchQuery(splitPricesRead(code));
  void client.prefetchQuery(fillingSplitsRead(code));
}
