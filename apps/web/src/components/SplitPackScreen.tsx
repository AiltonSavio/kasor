"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { hexToRgb } from "@/lib/carousel";
import { useSplitQuestions } from "@/lib/packSplit/useSplitQuestions";
import { accentFor, type Pack } from "@/lib/packs";
import { packPath } from "@/lib/routes";
import { Button } from "./Button";
import { PackArt } from "./PackArt";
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
    <div className="page pack-page split-pack-page">
      <SiteHeader />
      <div className="pack-page-bar">
        <Link href={packPath(code)} className="back-arrow" aria-label="Back to the pack">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          </svg>
        </Link>
      </div>
      <main className="pack-page-main">
        {pack === undefined || (pack && questions === undefined) ? (
          <PackPageSkeleton />
        ) : !pack || !questions || questions.length === 0 ? (
          <>
            <p className="packs-empty">This pack can't be split right now.</p>
            <Button href={packPath(code)}>Back to the pack</Button>
          </>
        ) : (
          <>
            <h1 className="pack-title">Split {pack.name}</h1>
            <VaultStage className="split-pack-stage" spotlight={false} glow={hexToRgb(accentFor(pack.price))}>
              <div className="split-pack-stage-art">
                <PackArt pack={pack} accent={accentFor(pack.price)} />
              </div>
            </VaultStage>
            <SplitPanel pack={pack} questions={questions} />
          </>
        )}
      </main>
    </div>
  );
}
