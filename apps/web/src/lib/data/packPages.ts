"use client";

import { infiniteQueryOptions, queryOptions, useQuery } from "@tanstack/react-query";
import { getSplitQuote, type SplitQuote } from "../packSplit/reads";
import type { QuestionPrices } from "../packSplit/types";
import { SHOWN_FOR } from "./client";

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

/** The photos of a pack's first page of Cards, for the finder's decoration: a miss draws nothing. */
export const packPhotosRead = (code: string) =>
  queryOptions({
    queryKey: ["pack", code, "photos"],
    queryFn: async (): Promise<string[]> => {
      const res = await fetch(`/api/packs/${encodeURIComponent(code)}?view=cards`);
      if (!res.ok) throw new Error(`pack page answered ${res.status}`);
      const page = (await res.json()) as PackCardPage;
      return page.items.flatMap((item) => item.image ?? []);
    },
    staleTime: SHOWN_FOR.packPage,
    retry: false,
  });

/** A pack's Pack Split questions with their prices. */
export const splitPricesRead = (code: string | undefined) =>
  queryOptions({
    queryKey: ["split-prices", code],
    queryFn: (): Promise<SplitQuote> => getSplitQuote(code ?? ""),
    enabled: code !== undefined,
    staleTime: SHOWN_FOR.splitPrices,
  });

/** Undefined while read; a pack whose prices could not be read offers none, and is asked again when next shown. */
export function useSplitQuestions(code: string | undefined): QuestionPrices[] | undefined {
  const read = useQuery(splitPricesRead(code));
  if (read.data) return read.data.open ? read.data.questions : [];
  return read.isError ? [] : undefined;
}
