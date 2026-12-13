"use client";

import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { hexToRgb } from "@/lib/carousel";
import { useSplitQuestions } from "@/lib/data/packPages";
import { takeOpenedFromHome } from "@/lib/homeReturn";
import { accentFor, type Pack } from "@/lib/packs";
import { HOME } from "@/lib/routes";
import { Button } from "./Button";
import { IntentLink } from "./IntentLink";
import { PackArt } from "./PackArt";
import { PackBorrow } from "./PackBorrow";
import { PackFacts } from "./PackFacts";
import { PackOrPumpLine } from "./PackOrPumpLine";
import { PackPageSkeleton } from "./PackSkeletons";
import { PackTabs } from "./PackTabs";
import { PinnedBar } from "./PinnedBar";
import { type RipOffer, RipRefusal } from "./RipRefusal";
import { SiteHeader } from "./SiteHeader";
import { SplitCard } from "./SplitCard";
import { VaultStage } from "./VaultStage";

export type PackDetailProps = {
  code?: string;
  pack: Pack | undefined;
  loading: boolean;
  rip:
    | { control: ReactNode }
    | {
        label: string;
        disabled: boolean;
        hint?: ReactNode;
        footnote?: ReactNode;
        onRip: (pack: Pack) => void;
      };
  token?: { back: string; sealPath?: string; sealImage?: string; art?: string };
  error?: string;
  refusal?: string;
  offer?: RipOffer;
  /** Set when the pack list could not be read: reads it again. */
  onRetry?: () => void;
};

export function PackDetailScreen({
  code,
  pack,
  loading,
  rip,
  token,
  error,
  refusal,
  offer,
  onRetry,
}: PackDetailProps) {
  const split = useSplitQuestions(token ? undefined : (pack?.code ?? code));
  const questions = token ? [] : split;
  const [page, setPage] = useState<HTMLDivElement | null>(null);
  // Opened from the home screen, the back arrow is Back: the home comes back as the Player left it, from what the router kept.
  const fromHome = useRef(false);
  useEffect(() => {
    if (code && takeOpenedFromHome(code)) fromHome.current = true;
  }, [code]);
  const shown = pack ? "pack" : loading ? "skeleton" : "none";
  // The skeleton and the pack are different elements: measure the stage and bar on screen now, never ones kept from before.
  useLayoutEffect(() => {
    if (!page || shown === "none") return;
    const stage = page.querySelector<HTMLElement>(".pack-stage");
    const bar = page.querySelector<HTMLElement>(".rip-bar");
    if (!stage || !bar) return;
    const measure = () => {
      const top = stage.getBoundingClientRect().top + window.scrollY;
      page.style.setProperty("--stage-top", `${Math.ceil(top)}px`);
      page.style.setProperty("--action-h", `${Math.ceil(bar.getBoundingClientRect().height)}px`);
    };
    measure();
    const watcher = new ResizeObserver(measure);
    for (const el of [page, bar, ...page.querySelectorAll<HTMLElement>(".pack-title")]) {
      watcher.observe(el);
    }
    return () => watcher.disconnect();
  }, [page, shown]);
  return (
    <div className="page pack-page" ref={setPage}>
      <SiteHeader />
      <div className="pack-page-bar">
        <IntentLink
          href={token?.back ?? HOME}
          className="back-arrow"
          aria-label="Back to the packs"
          onClick={(e) => {
            if (token || !fromHome.current || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            window.history.back();
          }}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          </svg>
        </IntentLink>
      </div>
      {pack ? (
        <main className={questions?.length === 0 ? "pack-page-main" : "pack-page-main with-split"}>
          <h1 className="pack-title">{pack.name}</h1>
          <PackFacts pack={pack} />
          <PackBorrow pack={pack} />
          <VaultStage className="pack-stage" spotlight={false} glow={hexToRgb(accentFor(pack.price))}>
            <div className="pack-page-art">
              <PackArt
                src={token?.art}
                sealPath={token?.sealPath}
                sealImage={token?.sealImage}
                pack={pack}
                priority="high"
                accent={accentFor(pack.price)}
              />
            </div>
          </VaultStage>
          {!token && (
            <>
              <SplitCard pack={pack} questions={questions} />
              <PackOrPumpLine pack={pack} />
            </>
          )}
          <PackTabs pack={pack} />
          <PinnedBar className="rip-bar">
            <RipRefusal error={error} offer={offer} />
            {"control" in rip ? (
              rip.control
            ) : (
              <>
                {rip.hint}
                <Button
                  variant="primary"
                  className="rip"
                  sweep
                  disabled={rip.disabled}
                  onClick={() => rip.onRip(pack)}
                >
                  {rip.label}
                </Button>
                {rip.footnote}
              </>
            )}
          </PinnedBar>
        </main>
      ) : (
        <main className={questions?.length === 0 ? "pack-page-main" : "pack-page-main with-split"}>
          {loading ? (
            <PackPageSkeleton showSplit={questions?.length !== 0} />
          ) : (
            <>
              {refusal ? (
                <RipRefusal error={refusal} offer={offer} />
              ) : onRetry ? (
                <>
                  <p className="packs-empty">This pack could not be loaded. Try again in a moment.</p>
                  <Button onClick={onRetry}>Look again</Button>
                </>
              ) : (
                <p className="packs-empty">This pack is not available right now.</p>
              )}
              <Button href={token?.back ?? HOME} variant={onRetry && !refusal ? "quiet" : "secondary"}>
                Back to the packs
              </Button>
            </>
          )}
        </main>
      )}
    </div>
  );
}
