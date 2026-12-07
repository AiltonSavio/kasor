"use client";

import Link from "next/link";
import { type ReactNode, useEffect, useState } from "react";
import { hexToRgb } from "@/lib/carousel";
import type { QuestionPrices, SplitSummary } from "@/lib/packSplit/types";
import { useFillingSplits } from "@/lib/packSplit/useFillingSplits";
import { useSplitQuestions } from "@/lib/packSplit/useSplitQuestions";
import { formatWait } from "@/lib/packSplit/view";
import { accentFor, type Pack } from "@/lib/packs";
import { readPacks } from "@/lib/readPacks";
import { packPath, splitPath } from "@/lib/routes";
import { Button } from "./Button";
import { IntentLink } from "./IntentLink";
import { PackArt } from "./PackArt";
import { PackFacts } from "./PackFacts";
import { SplitPanelSkeleton } from "./PackSkeletons";
import { SiteHeader } from "./SiteHeader";
import { Skeleton, SkLine } from "./Skeletons";
import { SplitPanel, type SplitPayFixture } from "./SplitPanel";
import { VaultStage } from "./VaultStage";

export function SplitPackScreen({ code }: { code: string }) {
  const [pack, setPack] = useState<Pack | null>();
  const questions = useSplitQuestions(code);
  const { filling, now } = useFillingSplits(code);
  useEffect(() => {
    let live = true;
    void readPacks().then(
      (packs) => live && setPack(packs.find((p) => p.code === code) ?? null),
      () => live && setPack(null),
    );
    return () => {
      live = false;
    };
  }, [code]);

  return (
    <SplitPackFrame code={code}>
      {pack === null || questions?.length === 0 ? (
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

export function SplitPackFrame({ code, children }: { code: string; children: ReactNode }) {
  return (
    <div className="page pack-page split-pack-page">
      <SiteHeader />
      <div className="pack-page-bar">
        <IntentLink href={packPath(code)} className="back-arrow" aria-label="Back to the pack">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          </svg>
        </IntentLink>
      </div>
      <main className="pack-page-main">{children}</main>
    </div>
  );
}

export function SplitPackView({
  pack,
  questions,
  filling,
  now,
  payFixture,
}: {
  pack: Pack | undefined;
  questions: QuestionPrices[] | undefined;
  filling: SplitSummary[];
  now: number;
  payFixture?: SplitPayFixture;
}) {
  return (
    <>
      <div className="split-pack-side">
        <h1 className="pack-title">{pack ? `Split ${pack.name}` : <SkLine width="6em" />}</h1>
        <div className="split-pack-facts">
          {pack ? (
            <PackFacts pack={pack} />
          ) : (
            <p className="pack-facts">
              <SkLine width="18.5em" />
            </p>
          )}
        </div>
        <VaultStage
          className="split-pack-stage"
          spotlight={false}
          glow={pack ? hexToRgb(accentFor(pack.price)) : undefined}
        >
          <div className="split-pack-stage-art">
            {pack ? <PackArt pack={pack} accent={accentFor(pack.price)} /> : <Skeleton className="sk-pack" />}
          </div>
        </VaultStage>
        <FillingRows splits={filling} now={now} />
      </div>
      {pack && questions ? (
        <SplitPanel pack={pack} questions={questions} filling={filling} now={now} payFixture={payFixture} />
      ) : (
        <SplitPanelSkeleton />
      )}
    </>
  );
}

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
