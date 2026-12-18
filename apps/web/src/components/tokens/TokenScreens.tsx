"use client";

import { isAddress } from "@solana/kit";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { trendingCoinsRead } from "@/lib/data/coinRange";
import { useMyTokens } from "@/lib/data/myTokens";
import { packPhotosRead } from "@/lib/data/packPages";
import { usePackList } from "@/lib/data/packs";
import {
  canRetryTokenRead,
  claimedTokensRead,
  TokenReadError,
  useFoundTokens,
  useTokenPacks,
} from "@/lib/data/tokenPacks";
import { HOME, MY_TOKENS, mintPath, tokensPath } from "@/lib/routes";
import { CLAIMED_SORTS, type ClaimedSort } from "@/lib/tokenPack/claimed";
import { FINDER_WAIT_MS, seededRandom, slabPacks, slabPhotos } from "@/lib/tokenPack/slabs";
import type { PackFilter } from "@/lib/tokenPack/view";
import { Button } from "../Button";
import { IntentLink } from "../IntentLink";
import { SiteHeader } from "../SiteHeader";
import { useViewer } from "../useViewer";
import { useWallet } from "../WalletContext";
import { CoinGeckoLink } from "./CoinGeckoLink";
import { MyTokensView } from "./MyTokensView";
import { TokenFindView } from "./TokenFindView";
import { TokenPackDetails, TokenPacksView } from "./TokenPacksView";
import { ShownChoice, TokensHead, type TokensShown, TokensTable, TokenTiles } from "./TokensView";

function Frame({
  back,
  action,
  children,
}: {
  action?: ReactNode;
  back?: { href: string; label: string };
  children: ReactNode;
}) {
  return (
    <div className="page tk-page">
      <SiteHeader />
      <div className="pack-page-bar tk-head">
        {back ? (
          <IntentLink href={back.href} className="tk-back">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
            </svg>
            {back.label}
          </IntentLink>
        ) : null}
        {action}
      </div>
      <main className="tk-stage">{children}</main>
    </div>
  );
}

const messageOf = (error: unknown) =>
  error instanceof TokenReadError ? error.message : "This can't be read right now. Try again.";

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
 * page. `settled` once every photo is ready to draw, or cannot be had.
 */
function useSlabs(): { slabs: string[]; settled: boolean } {
  const [seed] = useState(() => Math.random());
  const list = usePackList();
  const codes = list.packs ? slabPacks(list.packs, seededRandom(seed)) : [];
  const reads = useQueries({ queries: codes.map((code) => packPhotosRead(code)) });
  const read = reads.every((r) => !r.isPending);
  const photos = read
    ? slabPhotos(
        reads.map((r) => r.data ?? []),
        seededRandom(seed + 0.5),
      )
    : [];
  const images = useLoadedImages(photos);
  const listSettled = list.packs !== undefined || list.failed;
  return { slabs: images.loaded, settled: listSettled && read && images.settled };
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
  const art = useSlabs();
  const waited = useWaited(FINDER_WAIT_MS);
  // The finder shows itself whole: its trends and its Card photos arrive with its title and search, not after them.
  const ready = waited || (!trending.isPending && art.settled);
  return (
    <Frame>
      <div className="tk-home" data-ready={ready}>
        <TokenFindView
          query={query}
          trends={trending.data}
          trendsStale={trending.isRefetchError}
          slabs={art.slabs}
          loading={query ? found.isPending : trending.isPending}
          report={found.data}
          error={found.isError ? messageOf(found.error) : undefined}
          onQuery={(words) => {
            const next = words.trim();
            if (isAddress(next)) router.push(mintPath(next));
            else if (next && next === query) void found.refetch();
            else router.push(next ? `${HOME}?q=${encodeURIComponent(next)}` : HOME);
          }}
        />
        {query ? null : <TokenTiles tokens={claimed.data} sort={order} onSort={setOrder} />}
      </div>
    </Frame>
  );
}

const sortOf = (words: string | null): ClaimedSort => CLAIMED_SORTS.find((sort) => sort === words) ?? "hot";

/** The tokens the connected wallet holds, under the Tokens page's title and choice. */
function MyTokens({ choice }: { choice: ReactNode }) {
  const { openConnect } = useWallet();
  // While the remembered wallet comes back its address is already known, and the read needs only an address.
  const list = useMyTokens(useViewer());
  return (
    <section
      className="tk-claimed"
      aria-labelledby="tk-claimed-title"
      aria-busy={list.kind === "reading"}
      data-layout="mine"
    >
      <TokensHead choice={choice} as="h1" />
      <MyTokensView list={list} onConnect={openConnect} />
    </section>
  );
}

/**
 * Kasor's tokens, twelve a page, or only the ones the connected wallet holds; the choice, the order and the page stay in
 * the address, so a page can be shared.
 */
export function TokensScreen() {
  const router = useRouter();
  const params = useSearchParams();
  const sort = sortOf(params.get("sort"));
  return (
    <TokensPage
      shown={params.get("show") === "mine" ? "mine" : "all"}
      sort={sort}
      page={Number(params.get("page") ?? 1)}
      onShow={(next) => router.replace(next === "mine" ? MY_TOKENS : tokensPath(sort, 1), { scroll: false })}
      onSort={(next) => router.replace(tokensPath(next, 1), { scroll: false })}
    />
  );
}

/** The Tokens page for one choice, order and page, whatever names them: the address, or a fixture. */
export function TokensPage({
  shown,
  sort,
  page,
  onShow,
  onSort,
}: {
  shown: TokensShown;
  sort: ClaimedSort;
  page: number;
  onShow: (shown: TokensShown) => void;
  onSort: (sort: ClaimedSort) => void;
}) {
  const tokens = useQuery(claimedTokensRead());
  const choice = <ShownChoice shown={shown} onShow={onShow} />;
  return (
    <Frame>
      <div className="tk-tokens">
        {shown === "mine" ? (
          <MyTokens choice={choice} />
        ) : tokens.data ? (
          <TokensTable tokens={tokens.data} sort={sort} page={page} onSort={onSort} choice={choice} />
        ) : (
          <section className="tk-claimed" aria-labelledby="tk-claimed-title" aria-busy={tokens.isPending}>
            <TokensHead choice={choice} as="h1" />
            {tokens.isError ? (
              <div className="tk-claimed-away" role="alert">
                <p>{"The list of tokens can't be read right now."}</p>
                <Button variant="secondary" onClick={() => void tokens.refetch()}>
                  Try again
                </Button>
              </div>
            ) : (
              <p className="tk-claimed-away">Reading the tokens…</p>
            )}
          </section>
        )}
        <CoinGeckoLink />
      </div>
    </Frame>
  );
}

/** The Packs for one token, opened from search or from a shared link. */
export function TokenPacksScreen({ mint }: { mint: string }) {
  const read = useTokenPacks(mint);
  const catalogue = usePackList(undefined, { live: true });
  const [chosen, setChosen] = useState<string>();
  const [detailsOpen, setDetailsOpen] = useState(false);
  // A report stays drawn while it is asked again (a tab return), and when that ask fails for a reason that passes; a Rip
  // reads the Packs again before it pays.
  const refused = read.isError && (!read.data || !canRetryTokenRead(read.error));
  const current = !refused && (!read.isStale || read.isFetching) ? read.data : undefined;
  const details = detailsOpen ? current?.packs.find((p) => p.code === chosen) : undefined;
  const packs = catalogue.saved || catalogue.freshFailed ? undefined : catalogue.packs;
  useEffect(() => {
    if (detailsOpen && !details) setDetailsOpen(false);
  }, [detailsOpen, details]);
  const [filter, setFilter] = useState<PackFilter>({});
  const [shareUrl, setShareUrl] = useState(mintPath(mint));
  useEffect(() => setShareUrl(`${window.location.origin}${mintPath(mint)}`), [mint]);

  return (
    <Frame back={{ href: HOME, label: "Find another token" }}>
      {refused ? (
        <TokenReadProblem
          mint={mint}
          error={read.error}
          checking={read.isFetching}
          onRetry={() => void read.refetch()}
        />
      ) : current ? (
        <TokenPacksView
          report={current}
          chosen={chosen}
          onChoose={setChosen}
          onOpen={(code) => {
            setChosen(code);
            setDetailsOpen(true);
          }}
          catalogue={packs}
          filter={filter}
          onFilter={(change) => setFilter((f) => ({ ...f, ...change }))}
          onRefresh={() => void read.refetch()}
          refreshing={read.isFetching}
          shareUrl={shareUrl}
        />
      ) : read.data && !read.isFetching ? (
        <TokenReadProblem
          mint={mint}
          error={
            new TokenReadError(
              503,
              "EXPIRED",
              "These Pack checks have expired. Check again for current prices and stock.",
            )
          }
          onRetry={() => void read.refetch()}
        />
      ) : (
        <p className="tk-note" role="status">
          Checking the Packs and swap routes for this token…
        </p>
      )}
      <TokenPackDetails row={details} catalogue={packs} onClose={() => setDetailsOpen(false)} />
    </Frame>
  );
}

export function TokenReadProblem({
  mint,
  error,
  checking = false,
  onRetry,
}: {
  mint: string;
  error: unknown;
  /** Asked again: the refusal stays on screen until the answer replaces it. */
  checking?: boolean;
  onRetry: () => void;
}) {
  const lasting =
    error instanceof TokenReadError && (error.code === "UNKNOWN_TOKEN" || error.code === "INVALID_MINT");
  return (
    <section className="tk-problem-box">
      <p className="tk-problem" role="alert">
        {messageOf(error)}
      </p>
      <p className="tk-mint">
        <span className="tk-label">Address</span> <code>{mint}</code>
      </p>
      {lasting ? (
        <IntentLink href={`${HOME}?q=${encodeURIComponent(mint)}`} className="tk-link">
          Find the token by its name
        </IntentLink>
      ) : (
        <>
          <Button size="compact" pending={checking} onClick={onRetry}>
            Try again
          </Button>
          {error instanceof TokenReadError && error.code === "NO_PRICE" ? (
            <IntentLink href={HOME} className="tk-link">
              Find another token
            </IntentLink>
          ) : null}
        </>
      )}
    </section>
  );
}
