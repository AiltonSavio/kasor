"use client";

import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { type ReactNode, useState, useSyncExternalStore } from "react";
import { ripPayments } from "@/lib/checkoutRun/ripAttempt";
import { usePublicPage } from "@/lib/data/community";
import { usePackList } from "@/lib/data/packs";
import { canRetryTokenRead, logoAccentRead, mintIdentityRead } from "@/lib/data/tokenPacks";
import type { Pack } from "@/lib/packs";
import { accentStyle, pageAccent } from "@/lib/tokenAccent";
import { tokenSeal } from "@/lib/tokenMedallion";
import { type Published, pageLayout, pagePacks } from "@/lib/tokenPack/community";
import { mintPath } from "@/lib/tokenPack/mintPath";
import type { TokenNames } from "@/lib/tokenPack/token";
import { Button } from "../Button";
import { TokenPacksSkeleton } from "../PackSkeletons";
import { useOffersOnScreen } from "../PageOffers";
import { SiteHeader } from "../SiteHeader";
import { ToastOf } from "../Toasts";
import { CoinGeckoLink } from "./CoinGeckoLink";
import { PageVisit } from "./CommunityPage";
import { MintHeader, TokenUnavailable } from "./MintHeader";
import { Shelf } from "./Shelf";
import { TokenShelf, useShelf } from "./TokenShelf";
import "./mint-store.css";

export function MintStore({ mint }: { mint: string }) {
  const read = useQuery(mintIdentityRead(mint));
  const catalogue = usePackList(undefined, { live: true });
  const design = usePublicPage(mint);
  const page = design.data ?? undefined;
  // A creator's saved colour wins; it is known with the design, so only a page without one waits on its logo.
  const logo = useQuery({
    ...logoAccentRead(read.data?.image),
    enabled: Boolean(read.data) && !page?.draft.color,
  });
  const accent = page?.draft.color ? pageAccent(page.draft.color) : logo.data;
  useOffersOnScreen({ split: false, borrow: false, ripAgain: false });
  const params = useSearchParams();
  const source = params.get("source") === "button" ? "button" : "page";
  // A Pack's own screen is asked for: the wait is drawn as that screen, not as the shelf of Packs.
  const onePack = params.get("details") === "1";
  const requested = params.get("pack");
  const packs = catalogue.saved
    ? undefined
    : page && catalogue.packs
      ? pagePacks(catalogue.packs, page.draft)
      : catalogue.packs;
  const [payments] = useState(ripPayments);
  const attempt = useSyncExternalStore(payments.subscribe, payments.current, payments.current);
  const checkingMissing =
    catalogue.isFetching && (!packs?.length || (!!requested && !packs.some((p) => p.code === requested)));
  const failed = !attempt && (catalogue.failed || catalogue.freshFailed);
  const loading = !attempt && (!packs || (!catalogue.isFetchedAfterMount && checkingMissing));
  const gallery = !onePack && page?.draft.layout === "Gallery" && !!packs?.length && !failed && !loading;
  const header = read.data && (
    <MintHeader
      token={read.data}
      social={page?.draft.social}
      layout={onePack ? undefined : page?.draft.layout}
    />
  );
  return (
    <TokenPage accent={accent}>
      {!attempt && read.isError && (!read.data || !canRetryTokenRead(read.error)) ? (
        <TokenUnavailable
          mint={mint}
          error={read.error}
          checking={read.isFetching}
          onRetry={() => void read.refetch()}
        />
      ) : !read.data || (design.isPending && design.errorUpdateCount === 0) || (!accent && !attempt) ? (
        <TokenPacksSkeleton label="Reading token" header pack={onePack} />
      ) : (
        <>
          {page && <PageVisit id={page.id} source={source} />}
          {!gallery && header}
          <ToastOf
            kind="warning"
            words={design.isRefetchError && !design.isFetching && "Showing the last published design."}
            action={{ label: "Retry refresh", run: () => void design.refetch() }}
          />
          <ToastOf
            kind="warning"
            words={read.isRefetchError && !read.isFetching && "Showing saved token details."}
            action={{ label: "Try again", run: () => void read.refetch() }}
          />
          <Shelf
            catalogueFallback={
              failed ? (
                <Button onClick={catalogue.retry}>Retry loading Packs</Button>
              ) : loading ? (
                <TokenPacksSkeleton label="Reading Packs" pack={onePack} />
              ) : undefined
            }
            header={gallery ? header : undefined}
            payments={payments}
            page={page}
            seal={tokenSeal(read.data, page?.draft)}
            logo={read.data.image}
            packs={packs ?? []}
            checkingMissing={checkingMissing}
            mint={mint}
          />
          <CoinGeckoLink />
        </>
      )}
    </TokenPage>
  );
}

function TokenPage({
  accent,
  preview,
  children,
}: {
  accent: ReturnType<typeof pageAccent> | undefined;
  preview?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className="page mint-store"
      data-preview={preview || undefined}
      data-accent={accentStyle(accent) ? "token" : undefined}
      style={accentStyle(accent)}
      inert={preview}
    >
      <SiteHeader hideWallet={preview} />
      <main className="tk-stage">{children}</main>
    </div>
  );
}

export function StudioPage({ token, page, packs }: { token: TokenNames; page: Published; packs: Pack[] }) {
  const accent = pageAccent(page.draft.color);
  const seal = tokenSeal(token, page.draft);
  const shelf = useShelf(packs);
  const { pack } = shelf;
  const header = <MintHeader token={token} social={page.draft.social} layout={page.draft.layout} />;
  const gallery = page.draft.layout === "Gallery" && !!pack;
  return (
    <TokenPage accent={accent} preview>
      {!gallery && header}
      {pack ? (
        <TokenShelf
          header={gallery ? header : undefined}
          layout={pageLayout(page.draft.layout)}
          shelf={shelf}
          choose={() => {}}
          seal={seal}
          open={() => mintPath(token.mint)}
          onOpen={() => {}}
          rip={
            <Button variant="primary" className="rip" disabled>
              Rip · ${pack.price}
            </Button>
          }
        />
      ) : (
        <p className="tk-note tk-preview-empty">Select a Pack to preview.</p>
      )}
    </TokenPage>
  );
}
