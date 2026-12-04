"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { hexToRgb, type Rgb } from "@/lib/carousel";
import { getFillingSplits } from "@/lib/packSplit/client";
import type { SplitSummary } from "@/lib/packSplit/types";
import { useSplitQuestions } from "@/lib/packSplit/useSplitQuestions";
import { SPLIT_CARD_ART, splitCard, splitCardArt } from "@/lib/packSplit/view";
import { accentFor, type Pack } from "@/lib/packs";
import { splitPackPath } from "@/lib/routes";

type Pictured = { address: string; image?: string };

async function cardsOf(code: string, view: "pulls" | "held"): Promise<Pictured[]> {
  const res = await fetch(`/api/packs/${encodeURIComponent(code)}${view === "pulls" ? "?view=pulls" : ""}`);
  if (!res.ok) return [];
  return ((await res.json()) as { items?: Pictured[] }).items ?? [];
}

/** Real Cards of this pack for the card's art: its latest pulls, and the Cards it holds when those are too few. */
function useSplitCardArt(code: string, wanted: boolean): string[] {
  const [read, setRead] = useState<{ code: string; art: string[] }>();
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    void (async () => {
      const pulls = await cardsOf(code, "pulls").catch(() => []);
      const enough = splitCardArt(pulls, []).length === SPLIT_CARD_ART;
      const held = enough ? [] : await cardsOf(code, "held").catch(() => []);
      if (live) setRead({ code, art: splitCardArt(pulls, held) });
    })();
    return () => {
      live = false;
    };
  }, [code, wanted]);
  return read?.code === code ? read.art : [];
}

export function SplitCard({ pack }: { pack: Pack }) {
  const questions = useSplitQuestions(pack.code);
  const canSplit = (questions?.length ?? 0) > 0;
  const art = useSplitCardArt(pack.code, canSplit);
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
    <SplitCardView
      code={pack.code}
      accent={hexToRgb(accentFor(pack.price))}
      line={card.line}
      players={card.players}
      art={art}
    />
  );
}

export function SplitCardView({
  code,
  accent,
  line,
  players,
  art,
}: {
  code: string;
  accent: Rgb;
  line: string;
  players: number;
  art: readonly string[];
}) {
  return (
    <Link
      href={splitPackPath(code)}
      className="split-card"
      style={{ "--split-accent": accent.join(" ") } as React.CSSProperties}
    >
      <span className="split-card-text">
        <span className="split-card-title">Split this pack</span>
        <span className="split-card-line">{line}</span>
        {players > 0 ? (
          <span className="split-card-dots" aria-hidden="true">
            {Array.from({ length: Math.min(players, 3) }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: identical dots, one per Player
              <span key={i} className="split-card-dot" />
            ))}
          </span>
        ) : null}
      </span>
      {art.length > 0 ? (
        <span className="split-card-art" aria-hidden="true">
          {art.map((url, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: up to three pictures in a fixed order
            // biome-ignore lint/performance/noImgElement: Collector Crypt's own card image
            <img key={i} className="split-card-slab" src={url} alt="" loading="lazy" />
          ))}
        </span>
      ) : (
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
      )}
    </Link>
  );
}
