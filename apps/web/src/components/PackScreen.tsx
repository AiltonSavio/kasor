"use client";

import type { ReactNode } from "react";
import { commonRange, epicOdds, formatOdds, formatRange, type Pack } from "@/lib/packs";
import { TIERS, tierStyle } from "@/lib/rarity";
import { CoreNote } from "./CoreNote";
import { PackBorrow } from "./PackBorrow";
import { PackCarousel } from "./PackCarousel";
import { PackTabs } from "./PackTabs";
import { SiteHeader } from "./SiteHeader";
import { PacksSkeleton } from "./Skeletons";

export type PackScreenProps = {
  packs: Pack[] | undefined;
  packsError: boolean;
  onRetryPacks: () => void;
  index: number;
  onIndex: (next: number) => void;
  /** A tap on the centre pack: open its own screen. */
  onOpen: (pack: Pack) => void;
  /** "Your share is ready", above the carousel. */
  collect: ReactNode;
  /** The rip button's state. */
  rip: { label: string; disabled: boolean; hint?: ReactNode; onRip: (pack: Pack) => void };
  error?: string;
  leaving: boolean;
};

/** The first screen: a pack to choose and rip. No cards, no landing text. */
export function PackScreen(p: PackScreenProps) {
  const pack = p.packs?.[p.index];

  return (
    <div className={p.leaving ? "packs-screen leaving" : "packs-screen"}>
      <SiteHeader />
      {p.collect}

      <main className="packs-main">
        {p.packs === undefined && !p.packsError ? <PacksSkeleton onRetry={p.onRetryPacks} /> : null}
        {p.packsError || (p.packs && p.packs.length === 0) ? (
          <div className="packs-empty">
            <p>No pack can be ripped right now. Try again in a moment.</p>
            <button type="button" className="btn secondary" onClick={p.onRetryPacks}>
              Look again
            </button>
          </div>
        ) : null}

        {p.packs && p.packs.length > 0 && pack ? (
          <>
            <PackCarousel
              packs={p.packs}
              index={p.index}
              onIndex={p.onIndex}
              onOpen={(i) => p.packs?.[i] && p.onOpen(p.packs[i])}
              leaving={p.leaving}
            />
            <div className="pack-info" key={`info-${pack.code}`}>
              <h1 className="pack-title">{pack.name}</h1>
              <p className="pack-facts">
                <span className="facts-long">A common pull is worth </span>
                <span className="facts-short">Common pull </span>
                {formatRange(commonRange(pack).from, commonRange(pack).to)}
                <span aria-hidden="true"> · </span>
                <span className="nowrap">
                  <span className="tier-word" style={tierStyle("epic")}>
                    {TIERS.epic.name}
                  </span>{" "}
                  {formatOdds(epicOdds(pack))}
                  <CoreNote share={pack.coreShare} />
                </span>
              </p>
              <PackBorrow pack={pack} />
              {p.error ? (
                <p className="error" role="alert">
                  {p.error}
                </p>
              ) : null}
              <button
                type="button"
                className="btn primary rip"
                disabled={p.rip.disabled}
                onClick={() => p.rip.onRip(pack)}
              >
                {p.rip.label}
              </button>
              {p.rip.hint}
            </div>
            <PackTabs pack={pack} key={`tabs-${pack.code}`} />
          </>
        ) : null}
      </main>
    </div>
  );
}
