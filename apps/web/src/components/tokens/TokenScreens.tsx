"use client";

import { useQuery } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { InPlace } from "@/components/InPlace";
import { useMyTokens } from "@/lib/data/myTokens";
import { usePackList } from "@/lib/data/packs";
import { canRetryTokenRead, claimedTokensRead, TokenReadError, useTokenPacks } from "@/lib/data/tokenPacks";
import { HOME, MY_TOKENS, mintPath, tokensPath } from "@/lib/routes";
import { CLAIMED_SORTS, type ClaimedSort } from "@/lib/tokenPack/claimed";
import type { PackFilter } from "@/lib/tokenPack/view";
import { Button } from "../Button";
import { IntentLink } from "../IntentLink";
import { useViewer } from "../useViewer";
import { useWallet } from "../WalletContext";
import { CoinGeckoLink } from "./CoinGeckoLink";
import { MyTokensView } from "./MyTokensView";
import { TokenFrame as Frame, tokenErrorMessage as messageOf } from "./TokenFrame";
import { TokenPackDetails, TokenPacksView } from "./TokenPacksView";
import { TokensHead, type TokensOrder, TokensTable, TokensTableSkeleton } from "./TokensView";

export { TokenFindScreen } from "./TokenFindScreen";

const sortOf = (words: string | null): ClaimedSort => CLAIMED_SORTS.find((sort) => sort === words) ?? "hot";

/** The tokens the connected wallet holds, under the Tokens page's title, with Mine chosen in its order control. */
function MyTokens({ onSort }: { onSort: (sort: ClaimedSort) => void }) {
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
      <TokensHead order="mine" onSort={onSort} onMine={() => undefined} as="h1" />
      <MyTokensView list={list} onConnect={openConnect} />
    </section>
  );
}

/**
 * Kasor's tokens, twelve a page in an order, or only the ones the connected wallet holds; the order and the page stay in
 * the address, so a page can be shared.
 */
export function TokensScreen() {
  const router = useRouter();
  const params = useSearchParams();
  return (
    <TokensPage
      order={params.get("show") === "mine" ? "mine" : sortOf(params.get("sort"))}
      page={Number(params.get("page") ?? 1)}
      onOrder={(next) => router.replace(next === "mine" ? MY_TOKENS : tokensPath(next, 1), { scroll: false })}
    />
  );
}

/** The Tokens page for one order and page, whatever names them: the address, or a fixture. */
export function TokensPage({
  order,
  page,
  onOrder,
}: {
  order: TokensOrder;
  page: number;
  onOrder: (order: TokensOrder) => void;
}) {
  const tokens = useQuery(claimedTokensRead());
  const onMine = () => onOrder("mine");
  return (
    <Frame>
      <div className="tk-tokens">
        {order === "mine" ? (
          <MyTokens onSort={onOrder} />
        ) : tokens.data ? (
          <TokensTable tokens={tokens.data} sort={order} page={page} onSort={onOrder} onMine={onMine} />
        ) : tokens.isError ? (
          <section className="tk-claimed" aria-labelledby="tk-claimed-title">
            <TokensHead order={order} onSort={onOrder} onMine={onMine} as="h1" />
            <div className="tk-claimed-away">
              <InPlace because="screen">{"The list of tokens can't be read right now."}</InPlace>
              <Button variant="secondary" onClick={() => void tokens.refetch()}>
                Try again
              </Button>
            </div>
          </section>
        ) : (
          <TokensTableSkeleton order={order} onSort={onOrder} onMine={onMine} />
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
    <section className="tk-unavailable">
      <InPlace because="screen">{messageOf(error)}</InPlace>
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
