"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type CSSProperties, type ReactNode, useEffect, useState } from "react";
import { shortAddress } from "@/lib/accountMenu";
import { tokenPageTitle } from "@/lib/brand";
import { hexToRgb } from "@/lib/carousel";
import { NETWORK, NETWORKS } from "@/lib/config";
import { usePublicPage } from "@/lib/data/community";
import { usePackList } from "@/lib/data/packs";
import { useTokenSplit } from "@/lib/data/splits";
import { canRetryTokenRead, logoAccentRead, mintIdentityRead, TokenReadError } from "@/lib/data/tokenPacks";
import { ALL, chipsFor, filterPacks, indexAfterChip } from "@/lib/packFilter";
import { accentFor, type Pack } from "@/lib/packs";
import { cardCheckoutPath, HOME, splitPackPath, tokenCheckoutPath } from "@/lib/routes";
import { KASOR_GOLD, pageAccent } from "@/lib/tokenAccent";
import { tokenSeal } from "@/lib/tokenMedallion";
import type { Published, SplitContext } from "@/lib/tokenPack/community";
import { supportsTokenSplit } from "@/lib/tokenPack/community";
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
import { pressedPack } from "../pressedPack";
import { SiteHeader } from "../SiteHeader";
import { useViewer } from "../useViewer";
import { VaultStage } from "../VaultStage";
import { WhatsInside } from "../WhatsInside";
import { CommunityHeader, DesignedPack, PackChoices } from "./CommunityPage";
import { PriceFilter, ShareToken } from "./TokenPacksView";
import { useHeldElsewhere } from "./useHeldElsewhere";
import { usePouch } from "./usePouch";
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
  useOffersOnScreen({
    split: Boolean(page?.draft.actions?.split) && supportsTokenSplit(NETWORK),
    borrow: Boolean(page?.draft.actions?.borrow),
    ripAgain: Boolean(page?.draft.actions?.ripAgain),
  });
  const params = useSearchParams();
  const source = params.get("source") === "button" ? "button" : "page";
  // A Pack's own screen is asked for: the wait is drawn as that screen, not as the shelf of Packs.
  const onePack = params.get("details") === "1";
  const packs = catalogue.saved
    ? undefined
    : catalogue.packs?.filter((p) => !page || page.draft.packs.includes(p.code));
  return (
    <div
      className="page mint-store"
      data-accent={accent && accent.accent !== KASOR_GOLD ? "token" : undefined}
      style={
        accent && accent.accent !== KASOR_GOLD
          ? ({
              "--token-accent": accent.accent,
              "--token-ink": accent.ink,
              "--token-text": accent.text,
              "--token-glint": accent.ink === "#000000" ? "#ffffff" : "#000000",
            } as CSSProperties)
          : undefined
      }
    >
      <SiteHeader />
      <main className="tk-stage">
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
            {page ? (
              <CommunityHeader page={page} source={source} />
            ) : (
              <title>{tokenPageTitle(read.data.symbol)}</title>
            )}
            <MintHeader token={read.data} />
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
      </main>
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

function MintHeader({ token }: { token: TokenNames }) {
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
  const [chip, setChip] = useState(ALL.id);
  const [price, setPrice] = useState<number>();
  const selected = params.get("pack") ?? undefined;
  const details = params.get("details") === "1";
  const prices = packPrices(packs);
  const filtered = filterPacks(packs, chip).filter((p) => !price || p.price === price);
  const shown = details ? packs.filter((p) => p.code === selected) : filtered;
  const index = indexAfterChip(selected, shown);
  const pack = shown[index];
  const source = params.get("source") === "button" ? "&source=button" : "";
  const draft = page?.draft;
  const face = usePouch(pack, draft);
  const layout = draft?.layout ?? "Default";
  // On a Pack's own screen the address keeps saying so, with or without a checkout riding along.
  const screen = details ? "&details=1" : "";
  const checkout = useTokenCheckout({
    mint,
    code: pack?.code ?? "",
    community: page && { page, source: source ? "button" : "page" },
    session: params.get("session") ?? undefined,
    fromToken: true,
    place: {
      resumeAt: (id) => window.history.replaceState(null, "", path(pack?.code, id) + screen),
      land: (id, reveal) => {
        // The page under the Card goes back to the plain shelf; the Card's screen offers the checkout's choices.
        window.history.replaceState(null, "", path(pack?.code, null));
        router.push(cardCheckoutPath(reveal.card.address, id));
      },
      from: pressedPack,
      art: {
        sealPath: draft ? undefined : sealPath,
        sealImage: draft ? undefined : sealImage,
        pouchArt: face,
      },
    },
  });
  /** The shelf's address; an unpaid checkout rides along, so a reload resumes it. */
  const path = (code?: string, session: string | null | undefined = checkout.id) =>
    mintPath(mint, code) + source + (session ? `&session=${session}` : "");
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
        mintPath(mint, params.get("pack") ?? undefined) + source + screen,
      );
    }
    const s = checkout.session;
    if (step === "resume" && s)
      router.replace(
        s.state === "revealed" && s.card
          ? cardCheckoutPath(s.card.address, s.id)
          : tokenCheckoutPath(mint, s.pack?.code ?? s.confirming?.code ?? "", s.id),
      );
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
      {checkout.view.limited && <p className="tk-note">{checkout.view.limited.reason}</p>}
    </>
  );
  const split = (code: string) =>
    page?.draft.actions?.split && supportsTokenSplit(NETWORK) ? (
      <SplitLink
        code={code}
        context={{
          network: NETWORK,
          mint,
          page: page.id,
          revision: page.revision,
          source: source ? "button" : "page",
        }}
      />
    ) : null;
  const suggested =
    draft?.prefer === mint && NETWORK === "mainnet" && mint !== NETWORKS.mainnet.usdcMint ? (
      <p>Suggested payment · community token where supported. You can choose USDC.</p>
    ) : null;
  if (details)
    return pack ? (
      <PackScreen
        pack={pack}
        back={path(pack.code)}
        rip={rip}
        sheet={checkout.tokenPaySheet}
        art={
          page && layout !== "Default" ? (
            <DesignedPack pack={pack} page={page} art={face} />
          ) : (
            <VaultStage className="pack-stage" spotlight={false} glow={hexToRgb(accentFor(pack.price))}>
              <div className="pack-page-art">
                <PackArt
                  pack={pack}
                  src={face}
                  sealPath={draft ? undefined : sealPath}
                  sealImage={draft ? undefined : sealImage}
                  priority="high"
                  accent={accentFor(pack.price)}
                />
              </div>
            </VaultStage>
          )
        }
      >
        {suggested}
        {split(pack.code)}
      </PackScreen>
    ) : (
      <>
        <p role="status">This Pack is no longer on sale.</p>
        <Button variant="secondary" href={path()}>
          Back to Packs
        </Button>
      </>
    );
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
          onChange={(value) => {
            setPrice(value);
            choose();
          }}
        />
      </div>
      {checkout.tokenPaySheet}
      {pack ? (
        <>
          {draft && layout !== "Default" && (
            <PackChoices
              layout={layout}
              packs={shown}
              chosen={pack.code}
              choose={choose}
              accent={draft.color}
            />
          )}
          <div
            className={draft ? "community-backdrop" : undefined}
            style={
              draft
                ? { backgroundImage: draft.background ? `url(${draft.background})` : undefined }
                : { display: "contents" }
            }
          >
            {page && layout !== "Default" ? (
              <DesignedPack pack={pack} page={page} art={face} />
            ) : (
              <PackCarousel
                face={face}
                sealPath={draft ? undefined : sealPath}
                sealImage={draft ? undefined : sealImage}
                key={shown.map((p) => p.code).join(",")}
                packs={shown}
                index={index}
                onIndex={(i) => choose(shown[i].code)}
                onOpen={(i) => router.push(open(shown[i].code))}
                leaving={false}
              />
            )}
          </div>
          <div className="tk-pack pack-info still">
            <h2 className="pack-title">
              {pack.name}
              <Link href={open(pack.code)} aria-label="See what's inside" className="pack-title-link">
                <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M9 5l7 7-7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
                </svg>
              </Link>
            </h2>
            {suggested}
            <PackFacts pack={pack} />
            {rip}
            {split(pack.code)}
          </div>
          <WhatsInside pack={pack} />
        </>
      ) : (
        <PackFilterEmpty
          catalogue={packs}
          chip={chip}
          price={price}
          sealPath={draft ? undefined : sealPath}
          sealImage={draft ? undefined : sealImage}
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
  children,
}: {
  pack: Pack;
  back: string;
  /** The Rip button with whatever it has to say under it. */
  rip: ReactNode;
  /** The token payment sheet, when the Rip opened it. */
  sheet?: ReactNode;
  art: ReactNode;
  children?: ReactNode;
}) {
  return (
    <PackScreenShell back={back}>
      <h2 className="pack-title">{pack.name}</h2>
      <PackFacts pack={pack} />
      {art}
      {children}
      <PackTabs key={pack.code} pack={pack} />
      {sheet}
      <PinnedBar className="rip-bar">{rip}</PinnedBar>
    </PackScreenShell>
  );
}

function SplitLink({ code, context }: { code: string; context: SplitContext }) {
  const { data: questions, isError } = useTokenSplit(context, code, useViewer());
  if (isError || !questions?.length) return null;
  const query = new URLSearchParams({
    token: context.mint,
    design: `${context.page}.${context.revision}`,
    source: context.source,
  });
  return (
    <Button size="compact" href={`${splitPackPath(code)}?${query}`}>
      Pack Split
    </Button>
  );
}
