"use client";

import Link from "next/link";
import { type ReactNode, useLayoutEffect, useState } from "react";
import { useSplitQuestions } from "@/lib/data/packPages";
import { restorePackScroll } from "@/lib/homeReturn";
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
import { PacksSkeleton } from "./PackSkeletons";
import { type RipOffer, RipRefusal } from "./RipRefusal";
import { SiteHeader } from "./SiteHeader";
import { SplitCard } from "./SplitCard";
import { WhatsInside } from "./WhatsInside";

export type PackScreenProps = {
  packs: Pack[] | undefined;
  total: number;
  chips: readonly Chip[];
  chip: string;
  onChip: (id: string) => void;
  packsError: boolean;
  onRetryPacks: () => void;
  index: number;
  onIndex: (next: number) => void;
  onOpen: (pack: Pack) => void;
  /** A finger went down on this pack: its screen and data are fetched before the tap ends. */
  onIntent?: (pack: Pack) => void;
  collect: ReactNode;
  rip: {
    label: string;
    disabled: boolean;
    hint?: ReactNode;
    footnote?: ReactNode;
    onRip: (pack: Pack) => void;
  };
  error?: string;
  offer?: RipOffer;
  leaving: boolean;
};

export function PackScreen(p: PackScreenProps) {
  const pack = p.packs?.[p.index];
  const code = pack?.code;
  useLayoutEffect(() => {
    if (code) restorePackScroll(code);
  }, [code]);
  const questions = useSplitQuestions(pack?.code);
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
              onIntent={(i) => p.packs?.[i] && p.onIntent?.(p.packs[i])}
              leaving={p.leaving}
            />
            <div className={animate?.animate ? "pack-info" : "pack-info still"} key={`info-${pack.code}`}>
              <h1 className="pack-title">
                {pack.name}
                <Link
                  href={packPath(pack.code)}
                  prefetch={false}
                  onPointerDown={() => p.onIntent?.(pack)}
                  onPointerEnter={() => p.onIntent?.(pack)}
                  onFocus={() => p.onIntent?.(pack)}
                  className="pack-title-link"
                  aria-label="Open this pack"
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                    e.preventDefault();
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
              <SplitCard pack={pack} questions={questions} />
            </div>
            <WhatsInside pack={pack} key={`odds-${pack.code}`} />
          </>
        ) : null}
        <HomeMarkets />
      </main>
    </div>
  );
}
