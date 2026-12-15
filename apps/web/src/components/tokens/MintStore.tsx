"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { shortAddress } from "@/lib/accountMenu";
import { tokenPageTitle } from "@/lib/brand";
import { hexToRgb } from "@/lib/carousel";
import { usePublicPage } from "@/lib/data/community";
import { usePackList } from "@/lib/data/packs";
import { canRetryTokenRead, logoAccentRead, mintIdentityRead, TokenReadError } from "@/lib/data/tokenPacks";
import { ALL, chipsFor, filterPacks, indexAfterChip } from "@/lib/packFilter";
import { accentFor, type Pack } from "@/lib/packs";
import { cardCheckoutPath, HOME } from "@/lib/routes";
import { accentStyle, pageAccent } from "@/lib/tokenAccent";
import { tokenSeal } from "@/lib/tokenMedallion";
import type { Published } from "@/lib/tokenPack/community";
import { mintPath } from "@/lib/tokenPack/mintPath";
import type { TokenNames } from "@/lib/tokenPack/token";
import { packPrices } from "@/lib/tokenPack/view";
import { Button } from "../Button";
import { PackArt } from "../PackArt";
import { PackCarousel } from "../PackCarousel";
import { PackChips } from "../PackChips";
import { PackFacts } from "../PackFacts";
import { PackFilterEmpty } from "../PackFilterEmpty";
import { PackScreenShell } from "../PackScreenShell";
import { TokenPacksSkeleton } from "../PackSkeletons";
import { PackTabs } from "../PackTabs";
import { useOffersOnScreen } from "../PageOffers";
import { PinnedBar } from "../PinnedBar";
import { PriceFilter } from "../PriceFilter";
import { pressedPack } from "../pressedPack";
import { SiteHeader } from "../SiteHeader";
import { VaultStage } from "../VaultStage";
import { WhatsInside } from "../WhatsInside";
import { PageVisit, TokenLinks } from "./CommunityPage";
import { ShareToken } from "./TokenPacksView";
import { useHeldElsewhere } from "./useHeldElsewhere";
import { useTokenCheckout } from "./useTokenCheckout";
import "./mint-store.css";

export function MintStore({ mint }: { mint: string }) {
  const read = useQuery(mintIdentityRead(mint));
  const catalogue = usePackList(undefined, { live: true });
  const seal = tokenSeal(read.data?.image);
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
  const packs = catalogue.saved
    ? undefined
    : catalogue.packs?.filter((p) => !page || page.draft.packs.includes(p.code));
  return (
    <TokenPage accent={accent}>
      {read.isError && (!read.data || !canRetryTokenRead(read.error)) ? (
        <TokenUnavailable
          mint={mint}
          error={read.error}
          checking={read.isFetching}
          onRetry={() => void read.refetch()}
        />
      ) : !read.data || (design.isPending && design.errorUpdateCount === 0) || !accent ? (
        <TokenPacksSkeleton label="Reading token" header pack={onePack} />
      ) : (
        <>
          <title>{tokenPageTitle(read.data.symbol)}</title>
          {page && <PageVisit id={page.id} source={source} />}
          <MintHeader token={read.data} social={page?.draft.social} />
          {design.isRefetchError && (
            <p role="status">
              Showing the last published design.{" "}
              <Button size="text" onClick={() => void design.refetch()}>
                Retry refresh
              </Button>
            </p>
          )}
          {read.isRefetchError && (
            <p role="status">
              Showing saved token details.{" "}
              <Button variant="quiet" size="text" onClick={() => void read.refetch()}>
                Try again
              </Button>
            </p>
          )}
          {catalogue.failed || catalogue.freshFailed ? (
            <Button onClick={catalogue.retry}>Retry loading Packs</Button>
          ) : !packs ? (
            <TokenPacksSkeleton label="Reading Packs" pack={onePack} />
          ) : packs.length ? (
            <Shelf
              key={`${page?.id}.${page?.revision}`}
              page={page}
              sealPath={seal.path}
              sealImage={seal.image}
              packs={packs}
              mint={mint}
            />
          ) : (
            <p>No Packs are on sale right now.</p>
          )}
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
      data-accent={accentStyle(accent) ? "token" : undefined}
      style={accentStyle(accent)}
      inert={preview}
    >
      <SiteHeader hideWallet={preview} />
      <main className="tk-stage">{children}</main>
    </div>
  );
}

function MintLogo({ image }: { image?: string }) {
  // Match the seal request first. A plain image cached first can block canvas access in Chromium.
  const [mode, setMode] = useState<"anonymous" | "plain" | "failed">("anonymous");
  if (!image || mode === "failed")
    return (
      <svg className="tk-logo" width="56" height="56" viewBox="0 0 64 64" aria-hidden="true">
        <path fill="#e5c783" d="M32 12L48 32 32 52 16 32Z" />
      </svg>
    );
  return (
    // biome-ignore lint/performance/noImgElement: CoinGecko token icon
    <img
      key={mode}
      className="tk-logo"
      width="56"
      height="56"
      crossOrigin={mode === "anonymous" ? "anonymous" : undefined}
      src={image}
      alt=""
      onError={() => setMode(mode === "anonymous" ? "plain" : "failed")}
    />
  );
}

function MintHeader({ token, social }: { token: TokenNames; social?: string }) {
  const { mint, name, symbol, image } = token;
  const [copied, setCopied] = useState(false);
  return (
    <section className="tk-token" aria-label="Token">
      <div className="tk-token-head">
        <MintLogo key={image} image={image} />
        <div>
          <h1 className="tk-name">
            <span className="visually-hidden">Packs for </span>
            <bdi>{symbol}</bdi>
            {social && <TokenLinks social={social} />}
          </h1>
          <p className="tk-meta">
            {name !== symbol && (
              <>
                <bdi>{name}</bdi>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span className="mint-chain" role="img" aria-label="Solana" />
          </p>
        </div>
      </div>
      <div className="mint-side">
        <Button
          size="text"
          variant="quiet"
          className="mint-address"
          aria-label={copied ? "Address copied" : `Copy address ${mint}`}
          title={mint}
          aria-live="polite"
          onClick={() =>
            void navigator.clipboard.writeText(mint).then(
              () => setCopied(true),
              () => {},
            )
          }
          onBlur={() => setCopied(false)}
        >
          <code className="mint-full">{copied ? "Address copied" : mint}</code>
          <code className="mint-short">{copied ? "Copied" : shortAddress(mint)}</code>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M9 9h11v11H9zM5 15H4V4h11v1"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinejoin="round"
            />
          </svg>
        </Button>
        <ShareToken url={window.location.origin + mintPath(mint)} />
      </div>
    </section>
  );
}

/** An address that names no Solana token: the same screen as an unknown token, with no token header to show. */
export function NotAMint({ reason }: { reason: string }) {
  return <TokenUnavailable error={new TokenReadError(400, "INVALID_MINT", reason)} />;
}

/**
 * A token Kasor opens no Packs for (no price, unknown, unreadable): its header stays as on a working page, with the
 * reason and Find another token under it. Words that are no address (`mint` left out) get no header.
 */
function TokenUnavailable({
  mint,
  error,
  checking = false,
  onRetry,
}: {
  mint?: string;
  error: unknown;
  checking?: boolean;
  onRetry?: () => void;
}) {
  const refusal = error instanceof TokenReadError ? error : undefined;
  const unknown = refusal?.code === "UNKNOWN_TOKEN" || refusal?.code === "INVALID_MINT";
  const name = mint && (unknown ? "Unknown token" : shortAddress(mint));
  const token = refusal?.token ?? (mint && name ? { mint, name, symbol: name } : undefined);
  return (
    <>
      {token && <MintHeader token={token} />}
      <section className="mint-unavailable" data-reason={unknown ? "unknown" : "unpriced"} aria-live="polite">
        <span className="mint-unavailable-mark">
          {unknown ? (
            <svg className="mint-unavailable-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="10.5" cy="10.5" r="6.5" stroke="currentColor" strokeWidth="1.6" />
              <path
                d="M7.5 10.5h6M15.5 15.5 20 20"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          ) : (
            <svg className="mint-unavailable-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M2 12h5l2.5-5 4 10 2.5-5H22"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          )}
        </span>
        <h2>
          {unknown
            ? "Token not found"
            : refusal?.code === "NO_PRICE"
              ? "No price available"
              : "Can't read this token"}
        </h2>
        <p>
          {error instanceof TokenReadError ? error.message : "This token can't be read right now. Try again."}
        </p>
        <Button variant="primary" href={HOME}>
          Find another token
        </Button>
        {onRetry && canRetryTokenRead(error) && (
          <Button variant="quiet" size="text" pending={checking} onClick={onRetry}>
            Try again
          </Button>
        )}
      </section>
    </>
  );
}

function Shelf({
  mint,
  packs,
  sealPath,
  sealImage,
  page,
}: {
  page?: Published;
  mint: string;
  packs: Pack[];
  sealPath: string;
  sealImage?: string;
}) {
  const params = useSearchParams();
  const router = useRouter();
  const details = params.get("details") === "1";
  const shelf = useShelf(packs, params.get("pack") ?? undefined, details);
  const { pack } = shelf;
  const source = params.get("source") === "button" ? "button" : undefined;
  // On a Pack's own screen the address keeps saying so, with or without a checkout riding along.
  const screen = details ? "&details=1" : "";
  const checkout = useTokenCheckout({
    mint,
    code: pack?.code ?? "",
    community: page && { page, source: source ?? "page" },
    session: params.get("session") ?? undefined,
    place: {
      resumeAt: (id) => window.history.replaceState(null, "", path(pack?.code, id) + screen),
      land: (id, card) => {
        // The page under the Card goes back to the plain shelf; the Card's screen offers the checkout's choices.
        window.history.replaceState(null, "", path(pack?.code, null));
        router.push(cardCheckoutPath(card, id));
      },
      from: pressedPack,
      art: {
        sealPath: sealPath,
        sealImage: sealImage,
      },
    },
  });
  /** The shelf's address; its checkout rides along, so a reload resumes it. */
  const path = (code?: string, session: string | null | undefined = checkout.id) =>
    mintPath(mint, code, { source, session: session ?? undefined });
  const choose = (code?: string) => window.history.replaceState(null, "", path(code));
  const open = (code: string) => `${path(code, null)}&details=1`;
  const heldElsewhere = useHeldElsewhere(checkout.id);
  useEffect(() => {
    if (!checkout.id) return;
    const step = checkout.onShelf(heldElsewhere);
    if (step === "drop") {
      checkout.forget();
      window.history.replaceState(
        null,
        "",
        mintPath(mint, params.get("pack") ?? undefined, { source }) + screen,
      );
    }
    const s = checkout.session;
    if (step === "wait") checkout.waitHere();
    if (step === "resume" && s?.card) router.replace(cardCheckoutPath(s.card.address, s.id));
  });
  const rip = (
    <>
      <Button
        variant="primary"
        className="rip"
        sweep
        pending={checkout.pending}
        disabled={checkout.ripButton.disabled}
        onClick={checkout.rip}
      >
        {checkout.ripButton.label}
      </Button>
      {checkout.ripButton.hint && (
        <p className="tk-note" aria-live="polite">
          {checkout.ripButton.hint}
        </p>
      )}
      {checkout.notice && (
        <p className="tk-problem" role="alert">
          {checkout.notice}
        </p>
      )}
      {checkout.limited && <p className="tk-note">{checkout.limited.reason}</p>}
    </>
  );
  if (details)
    return pack ? (
      <PackScreen
        pack={pack}
        back={path(pack.code)}
        rip={rip}
        sheet={checkout.tokenPaySheet}
        art={
          <VaultStage className="pack-stage" spotlight={false} glow={hexToRgb(accentFor(pack.price))}>
            <div className="pack-page-art">
              <PackArt
                pack={pack}
                sealPath={sealPath}
                sealImage={sealImage}
                priority="high"
                accent={accentFor(pack.price)}
              />
            </div>
          </VaultStage>
        }
      />
    ) : (
      <>
        <p role="status">This Pack is no longer on sale.</p>
        <Button variant="secondary" href={path()}>
          Back to Packs
        </Button>
      </>
    );
  return (
    <TokenShelf
      shelf={shelf}
      sealPath={sealPath}
      sealImage={sealImage}
      choose={choose}
      open={open}
      onOpen={(code) => router.push(open(code))}
      rip={rip}
      sheet={checkout.tokenPaySheet}
    />
  );
}

function useShelf(packs: Pack[], selected?: string, details = false) {
  const [chip, setChip] = useState(ALL.id);
  const [price, setPrice] = useState<number>();
  const prices = packPrices(packs);
  const inChip = filterPacks(packs, chip);
  const filtered = inChip.filter((p) => !price || p.price === price);
  const shown = details ? packs.filter((p) => p.code === selected) : filtered;
  const index = indexAfterChip(selected, shown);
  const pack = shown[index];
  return { packs, chip, setChip, price, setPrice, prices, inChip, shown, index, pack };
}

export function StudioPage({ token, page, packs }: { token: TokenNames; page: Published; packs: Pack[] }) {
  const accent = pageAccent(page.draft.color);
  const seal = tokenSeal(token.image);
  const shelf = useShelf(packs);
  const { pack } = shelf;
  return (
    <TokenPage accent={accent} preview>
      <MintHeader token={token} social={page.draft.social} />
      {pack ? (
        <TokenShelf
          shelf={shelf}
          choose={() => {}}
          sealPath={seal.path}
          sealImage={seal.image}
          open={() => mintPath(token.mint)}
          onOpen={() => {}}
          rip={
            <Button variant="primary" className="rip" disabled>
              Rip · ${pack.price}
            </Button>
          }
        />
      ) : (
        <p>Select a Pack to preview.</p>
      )}
    </TokenPage>
  );
}

function TokenShelf({
  shelf,
  choose,
  sealPath,
  sealImage,
  open,
  rip,
  sheet,
  onOpen,
}: {
  shelf: ReturnType<typeof useShelf>;
  choose: (code?: string) => void;
  sealPath: string;
  sealImage?: string;
  open: (code: string) => string;
  rip: ReactNode;
  sheet?: ReactNode;
  onOpen: (code: string) => void;
}) {
  const { packs, chip, setChip, price, setPrice, prices, inChip, shown, index, pack } = shelf;
  return (
    <>
      <div className="tk-filters">
        <PackChips
          chips={chipsFor(packs, chip)}
          chosen={chip}
          onChoose={(id) => {
            setChip(id);
            choose();
          }}
        />
        <PriceFilter
          prices={prices}
          value={price}
          packs={inChip}
          onChange={(value) => {
            setPrice(value);
            choose();
          }}
        />
      </div>
      {sheet}
      {pack ? (
        <>
          <PackCarousel
            sealPath={sealPath}
            sealImage={sealImage}
            key={shown.map((p) => p.code).join(",")}
            packs={shown}
            index={index}
            onIndex={(i) => choose(shown[i].code)}
            onOpen={(i) => onOpen(shown[i].code)}
            leaving={false}
          />
          <div className="tk-pack pack-info still">
            <h2 className="pack-title">
              {pack.name}
              <Link href={open(pack.code)} aria-label="See what's inside" className="pack-title-link">
                <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M9 5l7 7-7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
                </svg>
              </Link>
            </h2>
            <PackFacts pack={pack} />
            {rip}
          </div>
          <WhatsInside pack={pack} />
        </>
      ) : (
        <PackFilterEmpty
          catalogue={packs}
          chip={chip}
          price={price}
          sealPath={sealPath}
          sealImage={sealImage}
          onFilter={(to) => {
            setChip(to.chip);
            setPrice(to.price);
            choose(to.pack?.code);
          }}
        />
      )}
    </>
  );
}

/** One Pack's own screen on a token's page: its name and facts, the Pack large on the stage, what is inside, Rip pinned. */
function PackScreen({
  pack,
  back,
  rip,
  sheet,
  art,
}: {
  pack: Pack;
  back: string;
  /** The Rip button with whatever it has to say under it. */
  rip: ReactNode;
  /** The token payment sheet, when the Rip opened it. */
  sheet?: ReactNode;
  art: ReactNode;
}) {
  return (
    <PackScreenShell back={back}>
      <h2 className="pack-title">{pack.name}</h2>
      <PackFacts pack={pack} />
      {art}
      <PackTabs key={pack.code} pack={pack} />
      {sheet}
      <PinnedBar className="rip-bar">{rip}</PinnedBar>
    </PackScreenShell>
  );
}
