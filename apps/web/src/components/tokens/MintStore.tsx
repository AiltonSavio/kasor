"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { NETWORK, NETWORKS } from "@/lib/config";
import { usePublicPage } from "@/lib/data/community";
import { usePackList } from "@/lib/data/packs";
import { useTokenSplit } from "@/lib/data/splits";
import { canRetryTokenRead, mintIdentityRead } from "@/lib/data/tokenPacks";
import { ALL, chipsFor, filterPacks, indexAfterChip } from "@/lib/packFilter";
import { formatPrice, type Pack } from "@/lib/packs";
import { cardCheckoutPath, splitPackPath, tokenCheckoutPath } from "@/lib/routes";
import type { Published, SplitContext } from "@/lib/tokenPack/community";
import { supportsTokenSplit } from "@/lib/tokenPack/community";
import { mintPath } from "@/lib/tokenPack/mintPath";
import type { TokenIdentity } from "@/lib/tokenPack/token";
import { packPrices } from "@/lib/tokenPack/view";
import { Button } from "../Button";
import { PackCarousel } from "../PackCarousel";
import { PackChips } from "../PackChips";
import { PackTabs } from "../PackTabs";
import { pressedPack } from "../pressedPack";
import { SiteHeader } from "../SiteHeader";
import { useViewer } from "../useViewer";
import { WhatsInside } from "../WhatsInside";
import { CoinGeckoLink } from "./CoinGeckoLink";
import { CommunityHeader, DesignedPack, PackChoices } from "./CommunityPage";
import { PriceFilter, ShareToken } from "./TokenPacksView";
import { TokenReadProblem } from "./TokenScreens";
import { useHeldElsewhere } from "./useHeldElsewhere";
import { usePouch } from "./usePouch";
import { useTokenCheckout } from "./useTokenCheckout";
import { useTokenSeal } from "./useTokenSeal";
import "./mint-store.css";

export function MintStore({ mint }: { mint: string }) {
  const read = useQuery(mintIdentityRead(mint));
  const catalogue = usePackList(undefined, { live: true });
  const seal = useTokenSeal(read.data?.image);
  const design = usePublicPage(mint);
  const page = design.data ?? undefined;
  const source = useSearchParams().get("source") === "button" ? "button" : "page";
  const packs = catalogue.saved
    ? undefined
    : catalogue.packs?.filter((p) => !page || page.draft.packs.includes(p.code));
  return (
    <div className="page mint-store">
      <SiteHeader />
      <main className="tk-stage">
        {read.isError && (!read.data || !canRetryTokenRead(read.error)) ? (
          <TokenReadProblem mint={mint} error={read.error} onRetry={() => void read.refetch()} />
        ) : !read.data || design.isPending ? (
          <p role="status">Reading token…</p>
        ) : (
          <>
            {page && <CommunityHeader page={page} source={source} />}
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
              <p role="status">Reading Packs…</p>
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
            <CoinGeckoLink attribution={ATTRIBUTION} />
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
      <svg className="tk-logo" width="52" height="52" viewBox="0 0 64 64" aria-hidden="true">
        <path fill="#e5c783" d="M32 12L48 32 32 52 16 32Z" />
      </svg>
    );
  return (
    // biome-ignore lint/performance/noImgElement: CoinGecko token icon
    <img
      key={mode}
      className="tk-logo"
      width="52"
      height="52"
      crossOrigin={mode === "anonymous" ? "anonymous" : undefined}
      src={image}
      alt=""
      onError={() => setMode(mode === "anonymous" ? "plain" : "failed")}
    />
  );
}

function MintHeader({ token }: { token: TokenIdentity }) {
  const [expanded, setExpanded] = useState(false);
  const { mint, name, symbol, image } = token;
  return (
    <section className="tk-token" aria-label="Token">
      <div className="tk-token-head">
        <MintLogo key={image} image={image} />
        <div>
          <h1 className="tk-name">
            Packs for <bdi>{symbol}</bdi>
          </h1>
          <p className="tk-meta">
            <bdi>{name}</bdi> · Solana
          </p>
        </div>
        <Button
          size="chip"
          variant="quiet"
          className="mint-expand"
          aria-expanded={expanded}
          aria-controls="mint-info"
          aria-label="Address and payment"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "−" : "+"}
        </Button>
      </div>
      <div className="mint-info" id="mint-info" data-expanded={expanded}>
        <p className="tk-mint">
          <code>{mint}</code>
        </p>
        <p>
          Pay in USDC
          {NETWORK === "mainnet" && mint !== NETWORKS.mainnet.usdcMint ? (
            <>
              {" "}
              or <bdi>{symbol}</bdi> where available
            </>
          ) : null}{" "}
          · Keep or sell your Card
        </p>
      </div>
      <ShareToken url={window.location.origin + mintPath(mint)} />
    </section>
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
  const checkout = useTokenCheckout({
    mint,
    code: pack?.code ?? "",
    community: page && { page, source: source ? "button" : "page" },
    session: params.get("session") ?? undefined,
    fromToken: true,
    place: {
      resumeAt: (id) => window.history.replaceState(null, "", path(pack?.code, id)),
      land: (id, reveal) => {
        // The page under the Card goes back to the plain shelf; the Card's screen offers the checkout's choices.
        window.history.replaceState(null, "", path(pack?.code, null));
        router.push(cardCheckoutPath(reveal.card.address, id));
      },
      from: pressedPack,
      art: { sealPath: draft ? undefined : sealPath, pouchArt: face },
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
      window.history.replaceState(null, "", mintPath(mint, params.get("pack") ?? undefined) + source);
    }
    const s = checkout.session;
    if (step === "resume" && s)
      router.replace(
        s.state === "revealed" && s.card
          ? cardCheckoutPath(s.card.address, s.id)
          : tokenCheckoutPath(mint, s.pack?.code ?? s.confirming?.code ?? "", s.id),
      );
  });
  return (
    <>
      {details ? (
        <Button variant="quiet" size="compact" href={path(pack?.code)}>
          Back to Packs
        </Button>
      ) : (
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
      )}
      {checkout.tokenPaySheet}
      {pack ? (
        <>
          {draft && !details && layout !== "Default" && (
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
                onOpen={(i) => {
                  if (!details) router.push(open(shown[i].code));
                }}
                leaving={false}
              />
            )}
          </div>
          <div className="tk-pack pack-info still">
            <h2 className="pack-title">
              {pack.name}
              {!details && (
                <Link href={open(pack.code)} aria-label="See what's inside" className="pack-title-link">
                  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M9 5l7 7-7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
                  </svg>
                </Link>
              )}
            </h2>
            {draft?.prefer === mint && NETWORK === "mainnet" && mint !== NETWORKS.mainnet.usdcMint && (
              <p>Suggested payment · community token where supported. You can choose USDC.</p>
            )}
            <Button variant="primary" className="rip" sweep pending={checkout.pending} onClick={checkout.rip}>
              Rip · {formatPrice(pack.price)}
            </Button>
            {checkout.notice && (
              <p className="tk-problem" role="alert">
                {checkout.notice}
              </p>
            )}
            {checkout.view.limited && <p className="tk-note">{checkout.view.limited.reason}</p>}
            {page?.draft.actions?.split && supportsTokenSplit(NETWORK) && (
              <SplitLink
                code={pack.code}
                context={{
                  network: NETWORK,
                  mint,
                  page: page.id,
                  revision: page.revision,
                  source: source ? "button" : "page",
                }}
              />
            )}
          </div>
          {details ? <PackTabs key={pack.code} pack={pack} /> : <WhatsInside pack={pack} />}
        </>
      ) : (
        <p role="status">{details ? "This Pack is no longer on sale." : "No Packs match these filters."}</p>
      )}
    </>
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
