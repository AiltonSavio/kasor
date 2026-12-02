"use client";

import Link from "next/link";
import { type ReactNode, useState } from "react";
import { ALL, type Chip, chipLabel } from "@/lib/packFilter";
import { type EntranceState, nextEntrance } from "@/lib/packInfoEntrance";
import type { Pack } from "@/lib/packs";
import { packPath } from "@/lib/routes";
import { Button } from "./Button";
import { HomeMarkets } from "./HomeMarkets";
import { PackBorrow } from "./PackBorrow";
import { PackCarousel } from "./PackCarousel";
import { PackChips } from "./PackChips";
import { PackFacts } from "./PackFacts";
import { type RipOffer, RipRefusal } from "./RipRefusal";
import { SiteHeader } from "./SiteHeader";
import { PacksSkeleton } from "./Skeletons";
import { SplitCard } from "./SplitCard";
import { WhatsInside } from "./WhatsInside";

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
  rip: {
    label: string;
    disabled: boolean;
    hint?: ReactNode;
    /** A line under the button (ticket 112: any token pays the rest). */
    footnote?: ReactNode;
    onRip: (pack: Pack) => void;
  };
  error?: string;
  /** After a pack sold out or paused at Rip: the next pack of its category. */
  offer?: RipOffer;
  leaving: boolean;
};

/**
 * The first screen: a pack to choose and rip, its odds, then a few open markets (ticket 123). The cards a pack holds and its
 * latest pulls are on the pack's own screen.
 */
export function PackScreen(p: PackScreenProps) {
  const pack = p.packs?.[p.index];
  // Which pack was shown before, to tell a move to another pack from the first pack replacing its skeleton: state adjusted while
  // rendering (React's pattern for a value derived from the last render), never a ref written during render.
  const [entrance, setEntrance] = useState<EntranceState>({});
  const animate = pack ? nextEntrance(entrance, pack.code) : undefined;
  if (animate && (animate.state.prev !== entrance.prev || animate.state.animFor !== entrance.animFor)) {
    setEntrance(animate.state);
  }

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
            <Button variant="quiet" size="text" className="chip-empty-all" onClick={() => p.onChip(ALL.id)}>
              See all packs
            </Button>
          </div>
        ) : null}
        {p.packsError || (p.packs && p.total === 0) ? (
          <div className="packs-empty">
            <p>No pack can be ripped right now. Try again in a moment.</p>
            <Button onClick={p.onRetryPacks}>Look again</Button>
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
            <div className={animate?.animate ? "pack-info" : "pack-info still"} key={`info-${pack.code}`}>
              {/* The name stays the heading's own words; the link is the arrow, stretched over the whole title (ticket 124). */}
              <h1 className="pack-title">
                {pack.name}
                <Link
                  href={packPath(pack.code)}
                  className="pack-title-link"
                  aria-label="Open this pack"
                  onClick={(e) => {
                    // a plain click opens the pack as a tap on it does; a new-tab click is the browser's
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                    e.preventDefault();
                    // a pack being ripped is on its way to the rip, as on the carousel
                    if (!p.leaving) p.onOpen(pack);
                  }}
                >
                  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M9 5l7 7-7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
                  </svg>
                </Link>
              </h1>
              <PackFacts pack={pack} />
              <PackBorrow pack={pack} />
              <RipRefusal error={p.error} offer={p.offer} />
              <Button
                variant="primary"
                className="rip"
                sweep
                disabled={p.rip.disabled}
                onClick={() => p.rip.onRip(pack)}
              >
                {p.rip.label}
              </Button>
              {p.rip.hint}
              {p.rip.footnote}
              <SplitCard pack={pack} />
            </div>
            <WhatsInside pack={pack} key={`odds-${pack.code}`} />
          </>
        ) : null}
        <HomeMarkets />
      </main>
    </div>
  );
}
