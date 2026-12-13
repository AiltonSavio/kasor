"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { shortAddress } from "@/lib/accountMenu";
import { NETWORK, NETWORKS } from "@/lib/config";
import { usePublicPage } from "@/lib/data/community";
import { usePackList } from "@/lib/data/packs";
import { useTokenSplit } from "@/lib/data/splits";
import { canRetryTokenRead, mintIdentityRead } from "@/lib/data/tokenPacks";
import { ALL, chipsFor, filterPacks, indexAfterChip } from "@/lib/packFilter";
import { formatPrice, type Pack } from "@/lib/packs";
import { splitPackPath, tokenBuyPath } from "@/lib/routes";
import type { Published, SplitContext } from "@/lib/tokenPack/community";
import { supportsTokenSplit } from "@/lib/tokenPack/community";
import { mintPath } from "@/lib/tokenPack/mintPath";
import type { TokenIdentity } from "@/lib/tokenPack/token";
import { packPrices } from "@/lib/tokenPack/view";
import { Button } from "../Button";
import { PackCarousel } from "../PackCarousel";
import { PackChips } from "../PackChips";
import { PackFacts } from "../PackFacts";
import { TokenPacksSkeleton } from "../PackSkeletons";
import { PackTabs } from "../PackTabs";
import { SiteHeader } from "../SiteHeader";
import { useViewer } from "../useViewer";
import { WhatsInside } from "../WhatsInside";
import { CommunityHeader, DesignedPack, PackChoices } from "./CommunityPage";
import { PriceFilter, ShareToken } from "./TokenPacksView";
import { TokenReadProblem } from "./TokenScreens";
import { usePouch } from "./usePouch";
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
        ) : !read.data || (design.isPending && design.errorUpdateCount === 0) ? (
          <TokenPacksSkeleton label="Reading token" header />
        ) : (
          <>
            {page && <CommunityHeader page={page} source={source} />}
            <MintHeader image={seal.image} token={read.data} />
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
              <TokenPacksSkeleton label="Reading Packs" />
            ) : packs.length ? (
              <Shelf
                key={`${page?.id}.${page?.revision}`}
                page={page}
                sealPath={seal.path}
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

function MintHeader({ token, image }: { token: TokenIdentity; image?: string }) {
  const { mint, name, symbol } = token;
  const [copied, setCopied] = useState(false);
  return (
    <section className="tk-token" aria-label="Token">
      <div className="tk-token-head">
        {image ? (
          // biome-ignore lint/performance/noImgElement: decoded CoinGecko token icon
          <img className="tk-logo" width="56" height="56" src={image} alt="" />
        ) : (
          <svg className="tk-logo" width="56" height="56" viewBox="0 0 64 64" aria-hidden="true">
            <path fill="#e5c783" d="M32 12L48 32 32 52 16 32Z" />
          </svg>
        )}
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

function Shelf({
  mint,
  packs,
  sealPath,
  page,
}: {
  page?: Published;
  mint: string;
  packs: Pack[];
  sealPath: string;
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
  const path = (code?: string) => mintPath(mint, code) + source;
  const draft = page?.draft;
  const face = usePouch(pack, draft);
  const layout = draft?.layout ?? "Default";
  const choose = (code?: string) => window.history.replaceState(null, "", path(code));
  const open = (code: string) => `${path(code)}&details=1`;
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
            <PackFacts pack={pack} />
            <Button
              variant="primary"
              className="rip"
              sweep
              href={`${tokenBuyPath(mint, pack.code)}?from=mint${page ? `&design=${page.id}.${page.revision}${source}` : ""}`}
            >
              Rip · {formatPrice(pack.price)}
            </Button>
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
