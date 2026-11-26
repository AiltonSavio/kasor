"use client";

import Link from "next/link";
import { type ReactNode, useEffect, useState } from "react";
import { accentFor, commonRange, epicOdds, formatOdds, formatRange, type Pack } from "@/lib/packs";
import { TIERS, tierStyle } from "@/lib/rarity";
import { HOME } from "@/lib/routes";
import { CoreNote } from "./CoreNote";
import { PackArt } from "./PackArt";
import { PackBorrow } from "./PackBorrow";
import { PackTabs } from "./PackTabs";
import { PinnedBar } from "./PinnedBar";
import { preloadRip3D } from "./rip3d/Rip3D";
import { SiteHeader } from "./SiteHeader";
import { PackPageSkeleton } from "./Skeletons";

export type PackDetailProps = {
  pack: Pack | undefined;
  loading: boolean;
  rip: { label: string; disabled: boolean; hint?: ReactNode; onRip: (pack: Pack) => void };
  error?: string;
};

/** One pack on its own screen: back arrow, title, the large pack and its Rip button, what's inside. A phone pins the button to the bottom; a wide window keeps it in the page and moves a compact one to the top bar once it has scrolled away. */
export function PackDetailScreen({ pack, loading, rip, error }: PackDetailProps) {
  const [hero, setHero] = useState<HTMLDivElement | null>(null);
  const [heroSeen, setHeroSeen] = useState(true);
  // On a wide window the Rip button sits under the pack; once it has scrolled away, a compact one appears in the top bar.
  useEffect(() => {
    if (!hero) return;
    const watcher = new IntersectionObserver(([entry]) => setHeroSeen(entry?.isIntersecting ?? true));
    watcher.observe(hero);
    return () => watcher.disconnect();
  }, [hero]);
  // A rip is likely from here: fetch the 3D code now so the rip does not wait for it (it stays out of every other screen's bundle).
  useEffect(() => {
    if (!pack || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    preloadRip3D().catch(() => undefined);
  }, [pack]);
  const ripControl = pack ? (
    <>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {rip.hint}
      <button
        type="button"
        className="btn primary rip"
        disabled={rip.disabled}
        onClick={() => rip.onRip(pack)}
      >
        {rip.label}
      </button>
    </>
  ) : null;
  return (
    <div className="page pack-page">
      <SiteHeader
        action={
          pack && !heroSeen ? (
            <button
              type="button"
              className="btn primary small header-rip"
              disabled={rip.disabled}
              onClick={() => rip.onRip(pack)}
            >
              {rip.label}
            </button>
          ) : undefined
        }
      />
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
          <p className="pack-facts">
            A common pull is worth {formatRange(commonRange(pack).from, commonRange(pack).to)}
            <span aria-hidden="true"> · </span>
            <span className="nowrap">
              <span className="tier-word" style={tierStyle("epic")}>
                {TIERS.epic.name}
              </span>{" "}
              {formatOdds(epicOdds(pack))}
            </span>
          </p>
          <CoreNote share={pack.coreShare} />
          <PackBorrow pack={pack} />
          <div className="pack-page-art">
            <PackArt pack={pack} accent={accentFor(pack.price)} />
          </div>
          <div className="rip-hero" ref={setHero}>
            {ripControl}
          </div>
          <PackTabs pack={pack} />
          <PinnedBar className="rip-bar">{ripControl}</PinnedBar>
        </main>
      ) : (
        <main className="pack-page-main">
          {loading ? (
            <PackPageSkeleton />
          ) : (
            <>
              <p className="packs-empty">This pack is not available right now.</p>
              <Link href={HOME} className="btn secondary">
                Back to the packs
              </Link>
            </>
          )}
        </main>
      )}
    </div>
  );
}
