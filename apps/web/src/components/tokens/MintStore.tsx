"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { shortAddress } from "@/lib/accountMenu";
import { tokenPageTitle } from "@/lib/brand";
import { hexToRgb } from "@/lib/carousel";
import { type RipPayments, ripPayments } from "@/lib/checkoutRun/ripAttempt";
import { NETWORK } from "@/lib/config";
import { usePublicPage } from "@/lib/data/community";
import { usePackList } from "@/lib/data/packs";
import { canRetryTokenRead, logoAccentRead, mintIdentityRead, TokenReadError } from "@/lib/data/tokenPacks";
import { parseEntrance } from "@/lib/entrance";
import { ALL, chipsFor, filterPacks, indexAfterChip } from "@/lib/packFilter";
import { accentFor, formatPrice, type Pack } from "@/lib/packs";
import { pouchPriceFor } from "@/lib/pouches";
import { cardCheckoutPath, HOME } from "@/lib/routes";
import { accentStyle, pageAccent } from "@/lib/tokenAccent";
import { tokenSeal } from "@/lib/tokenMedallion";
import { type Layout, type Published, pageLayout, pagePacks } from "@/lib/tokenPack/community";
import { mintPath } from "@/lib/tokenPack/mintPath";
import type { TokenNames } from "@/lib/tokenPack/token";
import { packPrices } from "@/lib/tokenPack/view";
import { Button } from "../Button";
import { ExplorerLink } from "../ExplorerLink";
import { InPlace } from "../InPlace";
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
import { useBriefly } from "../useBriefly";
import { VaultStage } from "../VaultStage";
import { WhatsInside } from "../WhatsInside";
import { CoinGeckoLink } from "./CoinGeckoLink";
import { PageVisit, TokenLinks } from "./CommunityPage";
import { ShareToken } from "./TokenPacksView";
import { useTokenCheckout } from "./useTokenCheckout";
import "./mint-store.css";

/** The shelf's Pack on a phone is 70% of its case, sized by the screen's height (`mint-store.css`); wider screens keep the carousel's own size. */
const SHELF_PACK_SIZES =
  "(max-width: 800px) min(52vw, max(99px, calc((100svh - 485px) * 0.483))), min(41.44vw, clamp(99px, calc((100svh - 480px) * 0.3864), 246px), 246px)";

const MISSING_PACK = "That Pack is no longer on this page.";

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
          <title>{tokenPageTitle(read.data)}</title>
          {page && <PageVisit id={page.id} source={source} />}
          {!gallery && header}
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
          {failed ? (
            <Button onClick={catalogue.retry}>Retry loading Packs</Button>
          ) : loading ? (
            <TokenPacksSkeleton label="Reading Packs" pack={onePack} />
          ) : !packs?.length && !attempt ? (
            !checkingMissing && <p>{requested ? MISSING_PACK : "No Packs are on sale right now."}</p>
          ) : (
            <Shelf
              header={gallery ? header : undefined}
              payments={payments}
              page={page}
              seal={tokenSeal(read.data, page?.draft)}
              logo={read.data.image}
              packs={packs ?? []}
              checkingMissing={checkingMissing}
              mint={mint}
            />
          )}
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

function MintLogo({ image, size = 56 }: { image?: string; size?: number }) {
  // Match the seal request first. A plain image cached first can block canvas access in Chromium.
  const [mode, setMode] = useState<"anonymous" | "plain" | "failed">("anonymous");
  if (!image || mode === "failed")
    return (
      <svg className="tk-logo" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
        <path fill="#e5c783" d="M32 12L48 32 32 52 16 32Z" />
      </svg>
    );
  return (
    // biome-ignore lint/performance/noImgElement: CoinGecko token icon
    <img
      key={mode}
      className="tk-logo"
      width={size}
      height={size}
      crossOrigin={mode === "anonymous" ? "anonymous" : undefined}
      src={image}
      alt=""
      onError={() => setMode(mode === "anonymous" ? "plain" : "failed")}
    />
  );
}

function MintHeader({ token, social, layout }: { token: TokenNames; social?: string; layout?: Layout }) {
  const named = pageLayout(layout) !== "Default" && token.name && token.symbol;
  const { mint, name, symbol, image } = token;
  const [copied, setCopied] = useBriefly();
  return (
    <section className="tk-token" aria-label="Token">
      <div className="tk-token-head">
        <MintLogo key={image} image={image} />
        <div>
          <h1 className="tk-name">
            <bdi>{named ? name : symbol}</bdi>
            <span className="visually-hidden"> Packs</span>
            {social && <TokenLinks social={social} />}
          </h1>
          <p className="tk-meta">
            {name !== symbol && (
              <>
                <bdi>{named ? symbol : name}</bdi>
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
          <code>{copied ? "Address copied" : mint}</code>
          <svg
            data-icon={copied ? "copied" : "copy"}
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <path
              d={copied ? "m4 12 5 5L20 6" : "M9 9h11v11H9zM5 15H4V4h11v1"}
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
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
  header,
  payments,
  checkingMissing,
  mint,
  packs,
  seal,
  logo,
  page,
}: {
  header?: ReactNode;
  payments: RipPayments;
  checkingMissing: boolean;
  page?: Published;
  mint: string;
  packs: Pack[];
  seal: ReturnType<typeof tokenSeal>;
  /** The token's own logo, for the back row of a Pack's screen on a phone, where the token bar is put away. */
  logo?: string;
}) {
  const params = useSearchParams();
  const router = useRouter();
  const entrance = parseEntrance(params.get("entrance"));
  // A row can select and press in the same event. Bridge only the selection until
  // Next commits replaceState. A new address always takes precedence.
  const [choice, setChoice] = useState<{ from: string; code: string }>();
  const query = params.toString();
  if (choice && choice.from !== query) setChoice(undefined);
  const selected = (choice?.from === query ? choice.code : params.get("pack")) ?? undefined;
  const missing = selected && !packs.some((pack) => pack.code === selected);
  const details = params.get("details") === "1" && !missing;
  const shelf = useShelf(packs, selected, details);
  const { pack } = shelf;
  const source = params.get("source") === "button" ? "button" : undefined;
  // On a Pack's own screen the address keeps saying so, with or without a checkout riding along.
  const checkout = useTokenCheckout({
    payments,
    mint,
    code: pack?.code ?? "",
    community: page && { page, source: source ?? "page" },
    session: params.get("session") ?? undefined,
    place: {
      resumeAt: (id) => window.history.replaceState(null, "", path(pack?.code, id, details)),
      land: (id, card) => {
        // The page under the Card goes back to the plain shelf; the Card's screen offers the checkout's choices.
        window.history.replaceState(null, "", path(pack?.code, null));
        router.push(cardCheckoutPath(card, id));
      },
      resume: (id, card) => router.replace(cardCheckoutPath(card, id)),
      drop: () => window.history.replaceState(null, "", path(params.get("pack") ?? undefined, null, details)),
      from: pressedPack,
      art: seal,
    },
  });
  /** The shelf's address; its checkout rides along, so a reload resumes it. */
  const path = (code?: string, session: string | null | undefined = checkout.id, showDetails = false) =>
    mintPath(mint, code, { entrance, source, session: session ?? undefined, details: showDetails });
  const choose = (code?: string) => window.history.replaceState(null, "", path(code));
  const open = (code: string) => path(code, null, true);
  const stuck = checkout.stuck;
  const rows = !details && (page?.draft.layout === "Compare" || page?.draft.layout === "Gallery");
  const recovery = stuck && (
    <p className="tk-problem" role="status">
      {stuck.text}{" "}
      <ExplorerLink
        signature={stuck.signature}
        network={NETWORK === "mainnet" ? "mainnet" : "devnet"}
        what={stuck.refund ? "refund" : "payment"}
      />
    </p>
  );
  const reserved = checkout.reservedCode;
  const checkoutPack = reserved ? packs.find((item) => item.code === reserved) : pack;
  const paidShown = shelf.shown.some((item) => item.code === reserved);
  const rip = (
    <>
      <Button
        variant="primary"
        className="rip"
        sweep
        pending={checkout.pending}
        aria-label={checkoutPack && rows ? `${checkout.ripButton.label} · ${checkoutPack.name}` : undefined}
        disabled={checkout.ripButton.disabled}
        onClick={() => {
          if (!payments.current()) void checkout.rip();
        }}
      >
        {checkout.ripButton.label}
      </Button>
      {checkout.ripButton.hint && (
        <p className={checkout.ripButton.balanceHint ? "tk-note balance-hint" : "tk-note"} aria-live="polite">
          {checkout.ripButton.hint}
        </p>
      )}
      {!rows && recovery}
      {checkout.notice && (
        <p className="tk-problem" role="alert">
          {checkout.notice}
        </p>
      )}
    </>
  );
  return (
    <>
      {checkout.tokenPaySheet}
      {!packs.length ? (
        !checkingMissing && <p>{selected ? MISSING_PACK : "No Packs are on sale right now."}</p>
      ) : details ? (
        pack ? (
          <PackScreen
            pack={pack}
            back={path(pack.code)}
            mark={<MintLogo key={logo} image={logo} size={28} />}
            rip={rip}
            art={
              <VaultStage className="pack-stage" spotlight={false} glow={hexToRgb(accentFor(pack.price))}>
                <div className="pack-page-art">
                  <PackArt pack={pack} {...seal} priority="high" accent={accentFor(pack.price)} />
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
        )
      ) : (
        <>
          {missing && !checkingMissing && <p role="status">{MISSING_PACK}</p>}
          <TokenShelf
            beforeRows={
              rows &&
              (recovery || checkout.paymentBlocked) && (
                <>
                  {!paidShown && recovery}
                  {checkout.paymentBlocked && shelf.shown.some((item) => item.code !== reserved) && (
                    <InPlace because="disabled" kind="warning">
                      Finish this checkout before buying another Pack.
                    </InPlace>
                  )}
                </>
              )
            }
            recovery={recovery}
            reserved={reserved}
            blocked={checkout.paymentBlocked}
            missingChoice={!!missing}
            key={`${page?.id}.${page?.revision}`}
            layout={pageLayout(page?.draft.layout)}
            header={header}
            actionFor={checkout.actionFor}
            busy={checkout.pending}
            selectNow={(code) => {
              if (checkout.pending || payments.current()) return false;
              flushSync(() => setChoice({ from: query, code }));
              choose(code);
              return true;
            }}
            shelf={shelf}
            seal={seal}
            choose={choose}
            open={open}
            onOpen={(code) => router.push(open(code))}
            rip={rip}
          />
        </>
      )}
    </>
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

type ShelfProps = {
  layout: Layout;
  beforeRows?: ReactNode;
  recovery?: ReactNode;
  reserved?: string;
  blocked?: boolean;
  missingChoice?: boolean;
  busy?: boolean;
  header?: ReactNode;
  actionFor?: ReturnType<typeof useTokenCheckout>["actionFor"];
  selectNow?: (code: string) => boolean;
  shelf: ReturnType<typeof useShelf>;
  choose: (code?: string) => void;
  seal: ReturnType<typeof tokenSeal>;
  open: (code: string) => string;
  rip: ReactNode;
  onOpen: (code: string) => void;
};
function TokenShelf(props: ShelfProps) {
  const { shelf, choose, seal, layout } = props;
  const { packs, chip, setChip, price, setPrice, prices, inChip, pack } = shelf;
  const View = { Default: DefaultLayout, Gallery, Compare, Showcase }[layout];
  const filters = (
    <div className="tk-filters">
      <PackChips
        chips={chipsFor(packs, chip)}
        chosen={chip}
        onChoose={(id) => {
          setChip(id);
          if (layout !== "Gallery" || !props.missingChoice) choose();
        }}
      />
      <PriceFilter
        prices={prices}
        value={price}
        packs={inChip}
        onChange={(value) => {
          setPrice(value);
          if (layout !== "Gallery" || !props.missingChoice) choose();
        }}
      />
    </div>
  );
  return pack ? (
    <View {...props} filters={filters} />
  ) : (
    <>
      {props.header}
      {filters}
      {props.beforeRows}
      <PackFilterEmpty
        catalogue={packs}
        chip={chip}
        price={price}
        {...seal}
        onFilter={(to) => {
          setChip(to.chip);
          setPrice(to.price);
          choose(to.pack?.code);
        }}
      />
    </>
  );
}
type LayoutProps = ShelfProps & { filters: ReactNode };
function DefaultLayout({
  shelf: { shown, index, pack },
  choose,
  seal,
  open,
  rip,
  onOpen,
  filters,
}: LayoutProps) {
  return (
    <>
      {filters}
      <PackCarousel
        {...seal}
        sizes={SHELF_PACK_SIZES}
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
        <PackOffer pack={pack} rip={rip} />
      </div>
      <WhatsInside pack={pack} />
    </>
  );
}

function PackOffer({ pack, rip }: { pack: Pack; rip: ReactNode }) {
  return (
    <>
      <PackFacts pack={pack} sellBack />
      {rip}
    </>
  );
}

function Pouch({
  item,
  seal,
  active = false,
  small = false,
}: {
  item: Pack;
  seal: ShelfProps["seal"];
  active?: boolean;
  small?: boolean;
}) {
  return (
    <div
      data-tier={pouchPriceFor(item.price)}
      className={active ? "layout-art community-face pack-lift" : "layout-art pack-lift"}
    >
      <PackArt
        pack={item}
        {...seal}
        accent={accentFor(item.price)}
        priority={active ? "high" : "low"}
        sizes={small ? "56px" : "(max-width:800px) 42vw, 190px"}
      />
    </div>
  );
}

// Use the short franchise name unless two Packs at the same price would look identical.
function choiceName(item: Pack, shown: Pack[]) {
  return shown.some(
    (other) => other !== item && other.category.label === item.category.label && other.price === item.price,
  )
    ? item.name
    : item.category.label;
}

function SelectedOdds({ pack, shown }: { pack: Pack; shown: Pack[] }) {
  return (
    <section className="selected-odds">
      <h3 aria-live="polite">
        <span className="visually-hidden">Odds and value</span> · {choiceName(pack, shown)}{" "}
        {formatPrice(pack.price)}
      </h3>
      <WhatsInside pack={pack} />
    </section>
  );
}

function RowRip({ item, props }: { item: Pack; props: LayoutProps }) {
  const { shelf, rip, actionFor, busy, selectNow } = props;
  const active = props.reserved ? props.reserved === item.code : shelf.pack === item;
  const action = actionFor?.(item.price);
  const label = action?.label ?? `Rip · ${formatPrice(item.price)}`;
  return (
    <div className="row-rip" data-selected-price={active ? item.price : undefined}>
      {active ? (
        rip
      ) : (
        <Button
          variant="primary"
          sweep
          className="rip"
          aria-label={`${label} · ${item.name}`}
          disabled={!selectNow || props.blocked || busy || (!!action?.note && !action.offer)}
          onClick={(event: React.MouseEvent<HTMLButtonElement>) => {
            const tile = event.currentTarget.closest<HTMLElement>("[data-choice]");
            if (!selectNow?.(item.code) || tile?.dataset.choice !== item.code) return;
            // Only the freshly selected checkout can authorize the press at this price.
            tile
              .querySelector<HTMLButtonElement>(`[data-selected-price="${item.price}"] button.rip`)
              ?.click();
          }}
        >
          {label}
        </Button>
      )}
    </div>
  );
}

function Gallery(props: LayoutProps) {
  const {
    shelf: { shown, pack },
    seal,
    choose,
    open,
    filters,
    header,
    rip,
  } = props;
  const offer = !props.missingChoice;
  return (
    <>
      <div className="gallery-sidebar">
        {header}
        <div className="gallery-action">
          {offer ? (
            <>
              <strong>
                {pack.name} · {formatPrice(pack.price)}
              </strong>
              <Link prefetch={false} href={open(pack.code)}>
                See inside ›
              </Link>
              <PackOffer
                pack={pack}
                rip={
                  props.reserved && props.reserved !== pack.code ? <RowRip item={pack} props={props} /> : rip
                }
              />
            </>
          ) : (
            <p role="status">Choose a Pack to continue.</p>
          )}
        </div>
      </div>
      <section className="layout-gallery">
        <h2 className="layout-heading">Choose a Pack</h2>
        {filters}
        {props.beforeRows}
        <div className="gallery-grid">
          {shown.map((item) => {
            const active = offer && pack === item;
            const face = (
              <>
                <Pouch item={item} seal={seal} active={active} />
                <span>{choiceName(item, shown)}</span>
              </>
            );
            const name = `${item.name} ${formatPrice(item.price)}`;
            return (
              <article key={item.code} data-choice={item.code}>
                <Button
                  size="text"
                  variant="quiet"
                  className="gallery-choice"
                  aria-label={name}
                  aria-pressed={active}
                  onClick={() => choose(item.code)}
                >
                  {face}
                  <strong>{formatPrice(item.price)}</strong>
                </Button>
                <Link
                  prefetch={false}
                  href={open(item.code)}
                  className="gallery-choice"
                  aria-label={`See what's inside ${name}`}
                >
                  {face}
                  <span className="gallery-inside">See inside ›</span>
                </Link>
                <div className="gallery-action">
                  <PackFacts pack={item} sellBack />
                  <RowRip item={item} props={props} />
                </div>
                {item.code === props.reserved && props.recovery}
              </article>
            );
          })}
        </div>
        {offer && <SelectedOdds pack={pack} shown={shown} />}
      </section>
    </>
  );
}

function Compare(props: LayoutProps) {
  const {
    shelf: { shown, pack },
    seal,
    open,
    filters,
  } = props;
  const tiers = new Set<number>();
  const fan = shown
    .filter((item) => {
      const tier = pouchPriceFor(item.price);
      if (tiers.has(tier)) return false;
      tiers.add(tier);
      return true;
    })
    .slice(0, 3);
  return (
    <section className="layout-compare">
      <div className="compare-fan" aria-hidden="true">
        {fan.map((item) => (
          <Pouch key={item.code} item={item} seal={seal} />
        ))}
      </div>
      {filters}
      {props.beforeRows && <div className="compare-notices">{props.beforeRows}</div>}
      <div className="compare-head" aria-hidden="true">
        <span>Pack</span>
        <span>Price</span>
        <span>Top pull and sale</span>
      </div>
      {shown.map((item) => {
        const active = item === pack;
        return (
          <div className="compare-row" key={item.code} data-choice={item.code}>
            <Link
              className="compare-choice"
              aria-label={`See what's inside ${item.name} ${formatPrice(item.price)}`}
              prefetch={false}
              href={open(item.code)}
            >
              <Pouch item={item} seal={seal} active={active} small />
              <span>{choiceName(item, shown)}</span>
              <strong>{formatPrice(item.price)}</strong>
            </Link>
            <PackFacts pack={item} sellBack />
            <div className="compare-action">
              <RowRip item={item} props={props} />
              {item.code === props.reserved && props.recovery}
            </div>
            <span aria-hidden="true" className="compare-arrow">
              ›
            </span>
          </div>
        );
      })}
    </section>
  );
}

function Showcase({ shelf: { shown, pack }, seal, choose, open, rip, filters }: LayoutProps) {
  return (
    <section className="layout-showcase">
      <h2 className="layout-heading">Choose a Pack</h2>
      {filters}
      <div className="showcase-list">
        {shown.map((item) => (
          <Button
            size="text"
            variant="quiet"
            key={item.code}
            data-choice={item.code}
            aria-pressed={item === pack}
            onClick={() => choose(item.code)}
          >
            <Pouch item={item} seal={seal} small />
            <span>{choiceName(item, shown)}</span>
            <strong>{formatPrice(item.price)}</strong>
          </Button>
        ))}
      </div>
      <div className="showcase-focus">
        <VaultStage className="pack-stage" glow={hexToRgb(accentFor(pack.price))}>
          <Link href={open(pack.code)} className="pack-page-art" aria-label="See what's inside">
            <PackArt pack={pack} {...seal} priority="high" accent={accentFor(pack.price)} />
          </Link>
        </VaultStage>
        <Link href={open(pack.code)}>
          See what's inside →<h2 className="pack-title">{pack.name} ›</h2>
        </Link>
        <PackOffer pack={pack} rip={rip} />
        <WhatsInside pack={pack} />
      </div>
    </section>
  );
}

/** One Pack's own screen on a token's page: its name and facts, the Pack large on the stage, what is inside, Rip pinned. */
function PackScreen({
  pack,
  back,
  mark,
  rip,
  art,
}: {
  pack: Pack;
  back: string;
  /** The token's small logo beside the back arrow. */
  mark: ReactNode;
  /** The Rip button with whatever it has to say under it. */
  rip: ReactNode;
  art: ReactNode;
}) {
  return (
    <PackScreenShell back={back} mark={mark}>
      <h2 className="pack-title">{pack.name}</h2>
      <PackFacts pack={pack} sellBack />
      {art}
      <PackTabs key={pack.code} pack={pack} />
      <PinnedBar className="rip-bar">{rip}</PinnedBar>
    </PackScreenShell>
  );
}
