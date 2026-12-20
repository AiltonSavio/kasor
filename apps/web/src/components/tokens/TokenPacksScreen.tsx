"use client";

import { useEffect, useState } from "react";
import { usePackList } from "@/lib/data/packs";
import { canRetryTokenRead, TokenReadError, useTokenPacks } from "@/lib/data/tokenPacks";
import { HOME, mintPath } from "@/lib/routes";
import type { PackFilter } from "@/lib/tokenPack/view";
import { Button } from "../Button";
import { InPlace } from "../InPlace";
import { IntentLink } from "../IntentLink";
import { TokenFrame as Frame, tokenErrorMessage as messageOf } from "./TokenFrame";
import { TokenPackDetails, TokenPacksView } from "./TokenPacksView";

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
