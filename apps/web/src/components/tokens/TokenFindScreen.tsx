"use client";

import { isAddress } from "@solana/kit";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { trendingCoinsRead } from "@/lib/data/coinRange";
import { packPhotosRead } from "@/lib/data/packPages";
import { usePackList } from "@/lib/data/packs";
import { claimedTokensRead, useFoundTokens } from "@/lib/data/tokenPacks";
import type { Pack } from "@/lib/packs";
import { HOME, mintPath } from "@/lib/routes";
import type { ClaimedSort } from "@/lib/tokenPack/claimed";
import { FINDER_WAIT_MS, seededRandom, slabPacks, slabPhotos } from "@/lib/tokenPack/slabs";
import { TokenFindView } from "./TokenFindView";
import { TokenFrame, tokenErrorMessage } from "./TokenFrame";
import { TokenTiles } from "./TokensView";

/** Which of these pictures the browser has drawn-ready, and whether every one has loaded or failed. */
function useLoadedImages(urls: readonly string[]): { loaded: string[]; settled: boolean } {
  const [state, setState] = useState<Record<string, boolean>>({});
  const key = urls.join(" ");
  useEffect(() => {
    let live = true;
    for (const url of key ? key.split(" ") : []) {
      const image = new Image();
      const done = (ok: boolean) => () => {
        if (live) setState((s) => (url in s ? s : { ...s, [url]: ok }));
      };
      image.onload = done(true);
      image.onerror = done(false);
      image.src = url;
    }
    return () => {
      live = false;
    };
  }, [key]);
  return { loaded: urls.filter((url) => state[url]), settled: urls.every((url) => url in state) };
}

/**
 * Four photos of real Cards for this visit: a Pack drawn from each of four franchises, then one Card of its first
 * page. Loaded behind the finder so decorative photos never delay the page.
 */
function useSlabs(packs: Pack[] | undefined): string[] {
  const [seed] = useState(() => Math.random());
  const codes = packs ? slabPacks(packs, seededRandom(seed)) : [];
  const reads = useQueries({ queries: codes.map((code) => packPhotosRead(code)) });
  const read = reads.every((r) => !r.isPending);
  const photos = read
    ? slabPhotos(
        reads.map((r) => r.data ?? []),
        seededRandom(seed + 0.5),
      )
    : [];
  return useLoadedImages(photos).loaded;
}

/** True once `ms` have passed since the screen was drawn. */
function useWaited(ms: number): boolean {
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), ms);
    return () => clearTimeout(timer);
  }, [ms]);
  return waited;
}

/** Find a token by name, ticker or mint. The words stay in the address (`?q=`), so a search can be shared too. */
export function TokenFindScreen() {
  const router = useRouter();
  const query = useSearchParams().get("q")?.trim() ?? "";
  const trending = useQuery(trendingCoinsRead());
  const found = useFoundTokens(query);
  const claimed = useQuery(claimedTokensRead());
  const [order, setOrder] = useState<ClaimedSort>("hot");
  const { packs } = usePackList();
  const slabs = useSlabs(packs);
  const waited = useWaited(FINDER_WAIT_MS);
  // Decorative Card photos load behind the screen so only the trends gate `data-ready`.
  const ready = waited || !trending.isPending;
  return (
    <TokenFrame>
      <div className="tk-home" data-ready={ready}>
        <TokenFindView
          query={query}
          trends={trending.data}
          trendsStale={trending.isRefetchError}
          slabs={slabs}
          loading={query ? found.isPending : trending.isPending}
          report={found.data}
          error={found.isError ? tokenErrorMessage(found.error) : undefined}
          onQuery={(words) => {
            const next = words.trim();
            if (isAddress(next)) router.push(mintPath(next));
            else if (next && next === query) void found.refetch();
            else router.push(next ? `${HOME}?q=${encodeURIComponent(next)}` : HOME);
          }}
        />
        {query ? null : <TokenTiles tokens={claimed.data} packs={packs} sort={order} onSort={setOrder} />}
      </div>
    </TokenFrame>
  );
}
