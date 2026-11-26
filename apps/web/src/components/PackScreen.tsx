"use client";

import type { ReactNode } from "react";
import { ALL, type Chip, chipLabel } from "@/lib/packFilter";
import { commonRange, epicOdds, formatOdds, formatRange, type Pack } from "@/lib/packs";
import { TIERS, tierStyle } from "@/lib/rarity";
import { CoreNote } from "./CoreNote";
import { PackBorrow } from "./PackBorrow";
import { PackCarousel } from "./PackCarousel";
import { PackChips } from "./PackChips";
import { PackTabs } from "./PackTabs";
import { SiteHeader } from "./SiteHeader";
import { PacksSkeleton } from "./Skeletons";

export type PackScreenProps = {
  /** The packs the chosen chip shows; undefined while the list loads. */
  packs: Pack[] | undefined;
  /** How many packs there are in all: a chip with none of its own says so and offers All. */
  total: number;
  chips: readonly Chip[];
  chip: string;
  onChip: (id: string) => void;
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
        {p.packs !== undefined && p.total > 0 ? (
          <PackChips chips={p.chips} chosen={p.chip} onChoose={p.onChip} />
        ) : null}
        {p.packs && p.packs.length === 0 && p.total > 0 ? (
          <div className="packs-empty chip-empty">
            <p className="chip-empty-title">No {chipLabel(p.chip)} packs right now</p>
            <button type="button" className="link-btn chip-empty-all" onClick={() => p.onChip(ALL.id)}>
              See all packs
            </button>
          </div>
        ) : null}
        {p.packsError || (p.packs && p.total === 0) ? (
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
              key={p.chip}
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
