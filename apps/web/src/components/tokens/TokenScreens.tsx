"use client";

import { isAddress } from "@solana/kit";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { trendingCoinsRead } from "@/lib/data/coinRange";
import { packTopCardRead } from "@/lib/data/packPages";
import { usePackList } from "@/lib/data/packs";
import { TokenReadError, useFoundTokens, useTokenPacks } from "@/lib/data/tokenPacks";
import { HOME, TOKENS, tokenPath } from "@/lib/routes";
import { mintPath } from "@/lib/tokenPack/mintPath";
import type { PackFilter } from "@/lib/tokenPack/view";
import { Button } from "../Button";
import { IntentLink } from "../IntentLink";
import { SiteHeader } from "../SiteHeader";
import { TokenFindView } from "./TokenFindView";
import { TokenPackDetails, TokenPacksView } from "./TokenPacksView";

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

const SLAB_FRANCHISES = ["pokemon", "onepiece", "basketball", "baseball"];

/** One real Card's photo from a Pack of each franchise, in a fixed order. */
function useSlabs(active: boolean): string[] {
  const { packs } = usePackList();
  const codes = active
    ? SLAB_FRANCHISES.flatMap((id) => packs?.find((p) => p.category.id === id)?.code ?? [])
    : [];
  return useQueries({ queries: codes.map((code) => packTopCardRead(code)) }).flatMap((r) => r.data ?? []);
}

/** Find a token by name, ticker or mint. The words stay in the address (`?q=`), so a search can be shared too. */
export function TokenFindScreen() {
  const router = useRouter();
  const query = useSearchParams().get("q")?.trim() ?? "";
  const trending = useQuery({ ...trendingCoinsRead(), enabled: !query });
  const found = useFoundTokens(query);
  const slabs = useSlabs(!query);
  return (
    <Frame>
      <TokenFindView
        key={query}
        query={query}
        trends={trending.data}
        trendsStale={trending.isRefetchError}
        slabs={slabs}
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
      <p className="tk-note tk-manage">
        Run a token?{" "}
        <IntentLink className="tk-link" href="/token-pack/preview">
          Manage its page
        </IntentLink>
      </p>
    </Frame>
  );
}

/** The Packs for one token, opened from search or from a shared link. */
export function TokenPacksScreen({ mint }: { mint: string }) {
  const read = useTokenPacks(mint);
  const catalogue = usePackList(undefined, { live: true });
  const [chosen, setChosen] = useState<string>();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const current = !read.isError && (!read.isStale || read.data?.problem) ? read.data : undefined;
  const details = detailsOpen ? current?.packs.find((p) => p.code === chosen) : undefined;
  const packs = catalogue.saved || catalogue.freshFailed ? undefined : catalogue.packs;
  useEffect(() => {
    if (detailsOpen && !details) setDetailsOpen(false);
  }, [detailsOpen, details]);
  const [filter, setFilter] = useState<PackFilter>({});
  const [shareUrl, setShareUrl] = useState(tokenPath(mint));
  useEffect(() => setShareUrl(`${window.location.origin}${tokenPath(mint)}`), [mint]);

  return (
    <Frame back={{ href: HOME, label: "Find another token" }}>
      {read.isError ? (
        <TokenReadProblem mint={mint} error={read.error} onRetry={() => void read.refetch()} />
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
  onRetry,
}: {
  mint: string;
  error: unknown;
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
        <IntentLink href={`${TOKENS}?q=${encodeURIComponent(mint)}`} className="tk-link">
          Find the token by its name
        </IntentLink>
      ) : (
        <Button size="compact" onClick={onRetry}>
          Try again
        </Button>
      )}
    </section>
  );
}
