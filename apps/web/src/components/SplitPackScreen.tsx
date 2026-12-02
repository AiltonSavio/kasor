"use client";

import Link from "next/link";
import { type ReactNode, useEffect, useState } from "react";
import { hexToRgb } from "@/lib/carousel";
import type { QuestionPrices, SplitSummary } from "@/lib/packSplit/types";
import { useFillingSplits } from "@/lib/packSplit/useFillingSplits";
import { useSplitQuestions } from "@/lib/packSplit/useSplitQuestions";
import { formatWait } from "@/lib/packSplit/view";
import { accentFor, type Pack } from "@/lib/packs";
import { packPath, splitPath } from "@/lib/routes";
import { Button } from "./Button";
import { PackArt } from "./PackArt";
import { PackFacts } from "./PackFacts";
import { SiteHeader } from "./SiteHeader";
import { PackPageSkeleton } from "./Skeletons";
import { SplitPanel } from "./SplitPanel";
import { VaultStage } from "./VaultStage";

/**
 * Splitting a pack (ticket 77): what Split beside Rip opens. The pack, then its questions with each answer's price and share
 * of the pack's recent pulls, and how to pay; taking an answer moves to the split's own screen.
 */
export function SplitPackScreen({ code }: { code: string }) {
  const [pack, setPack] = useState<Pack | null>();
  const questions = useSplitQuestions(code);
  const { filling, now } = useFillingSplits(code);
  useEffect(() => {
    let live = true;
    void fetch("/api/packs")
      .then((r) => r.json() as Promise<{ packs?: Pack[] }>)
      .then(
        (r) => live && setPack(r.packs?.find((p) => p.code === code) ?? null),
        () => live && setPack(null),
      );
    return () => {
      live = false;
    };
  }, [code]);

  return (
    <SplitPackFrame code={code}>
      {pack === undefined || (pack && questions === undefined) ? (
        <PackPageSkeleton />
      ) : !pack || !questions || questions.length === 0 ? (
        <>
          <p className="packs-empty">This pack can't be split right now.</p>
          <Button href={packPath(code)}>Back to the pack</Button>
        </>
      ) : (
        <SplitPackView pack={pack} questions={questions} filling={filling} now={now} />
      )}
    </SplitPackFrame>
  );
}

/** The split screen's page: the header, the way back to the pack, and its main column. */
export function SplitPackFrame({ code, children }: { code: string; children: ReactNode }) {
  return (
    <div className="page pack-page split-pack-page">
      <SiteHeader />
      <div className="pack-page-bar">
        <Link href={packPath(code)} className="back-arrow" aria-label="Back to the pack">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          </svg>
        </Link>
      </div>
      <main className="pack-page-main">{children}</main>
    </div>
  );
}

/** The pack on its stage and the answers to take (mockups A1 and P1a), once the pack and its prices are read. */
export function SplitPackView({
  pack,
  questions,
  filling,
  now,
}: {
  pack: Pack;
  questions: QuestionPrices[];
  filling: SplitSummary[];
  now: number;
}) {
  return (
    <>
      <div className="split-pack-side">
        <h1 className="pack-title">Split {pack.name}</h1>
        <div className="split-pack-facts">
          <PackFacts pack={pack} />
        </div>
        <VaultStage className="split-pack-stage" spotlight={false} glow={hexToRgb(accentFor(pack.price))}>
          <div className="split-pack-stage-art">
            <PackArt pack={pack} accent={accentFor(pack.price)} />
          </div>
        </VaultStage>
        <FillingRows splits={filling} now={now} />
      </div>
      <SplitPanel pack={pack} questions={questions} filling={filling} now={now} />
    </>
  );
}

/** Splits filling (mockup A1, wide screens): each split on this pack still taking Players, opening its own page. */
function FillingRows({ splits, now }: { splits: SplitSummary[]; now: number }) {
  const open = splits.filter((s) => s.state === "Open" && s.joinDeadline > now);
  if (open.length === 0) return null;
  return (
    <section className="split-filling" aria-label="Splits filling">
      <h2 className="split-filling-title">Splits filling</h2>
      {open.map((s) => (
        <Link key={s.address} href={splitPath(s.address)} className="split-filling-row">
          <span className="split-filling-question">{s.title}</span>
          <span>
            {s.answers.filter((a) => a.holder !== undefined).length} of {s.answers.length} taken
          </span>
          <span>{formatWait(s.joinDeadline - now)} left</span>
        </Link>
      ))}
    </section>
  );
}
