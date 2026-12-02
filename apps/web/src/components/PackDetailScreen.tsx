"use client";

import Link from "next/link";
import { type ReactNode, useEffect, useLayoutEffect, useState } from "react";
import { hexToRgb } from "@/lib/carousel";
import { accentFor, type Pack } from "@/lib/packs";
import { HOME } from "@/lib/routes";
import { Button } from "./Button";
import { PackArt } from "./PackArt";
import { PackBorrow } from "./PackBorrow";
import { PackFacts } from "./PackFacts";
import { PackTabs } from "./PackTabs";
import { PinnedBar } from "./PinnedBar";
import { type RipOffer, RipRefusal } from "./RipRefusal";
import { preloadRip3D } from "./rip3d/Rip3D";
import { SiteHeader } from "./SiteHeader";
import { PackPageSkeleton } from "./Skeletons";
import { SplitCard } from "./SplitCard";
import { VaultStage } from "./VaultStage";

export type PackDetailProps = {
  pack: Pack | undefined;
  loading: boolean;
  rip: {
    label: string;
    disabled: boolean;
    hint?: ReactNode;
    /** A line under the button (ticket 112: any token pays the rest). */
    footnote?: ReactNode;
    onRip: (pack: Pack) => void;
  };
  error?: string;
  /** A machine's refusal before any payment: the only message the missing-pack slot shows. */
  refusal?: string;
  offer?: RipOffer;
};

/** The pack, its contents, and the Rip action pinned below them in the viewport. */
export function PackDetailScreen({ pack, loading, rip, error, refusal, offer }: PackDetailProps) {
  const [page, setPage] = useState<HTMLDivElement | null>(null);
  // Size the pack to the space above the pinned action, including any hint or refusal.
  useLayoutEffect(() => {
    if (!page || !pack) return;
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
  }, [page, pack]);
  // A rip is likely from here: fetch the 3D code now so the rip does not wait for it (it stays out of every other screen's bundle).
  useEffect(() => {
    if (!pack || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    preloadRip3D().catch(() => undefined);
  }, [pack]);
  return (
    <div className="page pack-page" ref={setPage}>
      <SiteHeader />
      <div className="pack-page-bar">
        <Link href={HOME} className="back-arrow" aria-label="Back to the packs">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          </svg>
        </Link>
      </div>
      {pack ? (
        <main className="pack-page-main">
          <h1 className="pack-title">{pack.name}</h1>
          <PackFacts pack={pack} />
          <PackBorrow pack={pack} />
          <VaultStage className="pack-stage" spotlight={false} glow={hexToRgb(accentFor(pack.price))}>
            <div className="pack-page-art">
              <PackArt pack={pack} accent={accentFor(pack.price)} />
            </div>
          </VaultStage>
          <SplitCard pack={pack} />
          <PackTabs pack={pack} />
          <PinnedBar className="rip-bar">
            <RipRefusal error={error} offer={offer} />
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
          </PinnedBar>
        </main>
      ) : (
        <main className="pack-page-main">
          {loading ? (
            <PackPageSkeleton />
          ) : (
            <>
              {refusal ? (
                // The refused pack has left the list: its page keeps the reason and the next pack to try.
                <RipRefusal error={refusal} offer={offer} />
              ) : (
                <p className="packs-empty">This pack is not available right now.</p>
              )}
              <Button href={HOME}>Back to the packs</Button>
            </>
          )}
        </main>
      )}
    </div>
  );
}
