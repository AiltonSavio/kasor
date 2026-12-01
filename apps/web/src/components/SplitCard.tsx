"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getFillingSplits } from "@/lib/packSplit/client";
import type { SplitSummary } from "@/lib/packSplit/types";
import { useSplitQuestions } from "@/lib/packSplit/useSplitQuestions";
import { splitCard } from "@/lib/packSplit/view";
import type { Pack } from "@/lib/packs";
import { splitPackPath } from "@/lib/routes";

/**
 * The split card under Rip (ticket 77, mockup M4), where Pack Splits run and the pack has questions: Split this pack, how many
 * splits are filling and the cheapest seat. It opens the pack's split screen.
 */
export function SplitCard({ pack }: { pack: Pack }) {
  const questions = useSplitQuestions(pack.code);
  const canSplit = (questions?.length ?? 0) > 0;
  const [filling, setFilling] = useState<{ code: string; splits: SplitSummary[] }>();
  useEffect(() => {
    if (!canSplit) return;
    let live = true;
    void getFillingSplits(pack.code).then(
      (splits) => live && setFilling({ code: pack.code, splits }),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [pack.code, canSplit]);
  if (!questions || !canSplit) return null;
  const card = splitCard(questions, filling?.code === pack.code ? filling.splits : []);
  return (
    <Link href={splitPackPath(pack.code)} className="split-card">
      <span className="split-card-text">
        <span className="split-card-title">Split this pack</span>
        <span className="split-card-line">{card.line}</span>
      </span>
      {card.players > 0 ? (
        <span className="split-card-dots" aria-hidden="true">
          {Array.from({ length: Math.min(card.players, 3) }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: identical dots, one per Player
            <span key={i} className="split-card-dot" />
          ))}
        </span>
      ) : null}
      <svg
        className="split-card-chevron"
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
      >
        <path d="M9 5l7 7-7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      </svg>
    </Link>
  );
}
