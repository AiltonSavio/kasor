"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useState } from "react";
import { hexToRgb, type Rgb } from "@/lib/carousel";
import { packPagesRead } from "@/lib/data/packPages";
import type { QuestionPrices } from "@/lib/packSplit/types";
import { SPLIT_CARD_ART, splitCardArt, splitCardLine } from "@/lib/packSplit/view";
import { accentFor, type Pack } from "@/lib/packs";
import { splitPackPath } from "@/lib/routes";
import { SplitCardSkeleton } from "./PackSkeletons";

const PICTURE_WAIT_MS = 4_000;

/** Settles once the picture is in the browser's cache, or cannot be had, so the card is drawn with its art, not before it. */
const loaded = (url: string) =>
  new Promise<boolean>((done) => {
    const image = new Image();
    const timer = setTimeout(() => done(false), PICTURE_WAIT_MS);
    const settle = (ok: boolean) => () => {
      clearTimeout(timer);
      done(ok);
    };
    image.onload = settle(true);
    image.onerror = settle(false);
    image.src = url;
  });

/**
 * Real Cards of this pack for the card's art: its latest pulls, and the Cards it holds when those are too few. Both are the
 * first pages the pack's tabs show. Undefined until the pictures have loaded.
 */
function useSplitCardArt(code: string, wanted: boolean): string[] | undefined {
  const pulls = useInfiniteQuery({ ...packPagesRead(code, "pulls"), enabled: wanted });
  const firstPulls = pulls.isError ? [] : pulls.data?.pages[0]?.items;
  const enough = firstPulls !== undefined && splitCardArt(firstPulls, []).length === SPLIT_CARD_ART;
  const held = useInfiniteQuery({
    ...packPagesRead(code, "cards"),
    enabled: wanted && firstPulls !== undefined && !enough,
  });
  const firstHeld = enough ? [] : held.isError ? [] : held.data?.pages[0]?.items;
  const urls = firstPulls && firstHeld ? splitCardArt(firstPulls, firstHeld) : undefined;
  const wantedKey = urls && JSON.stringify(urls);
  const [read, setRead] = useState<{ key: string; art: string[] }>();
  useEffect(() => {
    if (wantedKey === undefined) return;
    const list = JSON.parse(wantedKey) as string[];
    let live = true;
    void Promise.all(list.map(loaded)).then((shown) => {
      if (live) setRead({ key: wantedKey, art: list.filter((_, i) => shown[i]) });
    });
    return () => {
      live = false;
    };
  }, [wantedKey]);
  return read && read.key === wantedKey ? read.art : undefined;
}

export function SplitCard({ pack, questions }: { pack: Pack; questions: QuestionPrices[] | undefined }) {
  const canSplit = (questions?.length ?? 0) > 0;
  const art = useSplitCardArt(pack.code, canSplit);
  if (questions?.length === 0) return null;
  if (!questions || !art) return <SplitCardSkeleton />;
  return (
    <SplitCardView
      code={pack.code}
      accent={hexToRgb(accentFor(pack.price))}
      line={splitCardLine(questions)}
      art={art}
    />
  );
}

export function SplitCardView({
  code,
  accent,
  line,
  art,
}: {
  code: string;
  accent: Rgb;
  line: string;
  art: readonly string[];
}) {
  return (
    <Link
      href={splitPackPath(code)}
      className="split-card"
      style={{ "--split-accent": accent.join(" ") } as React.CSSProperties}
    >
      <span className="split-card-light" aria-hidden="true" />
      <span className="split-card-text">
        <span className="split-card-title">Split this pack</span>
        <span className="split-card-line">{line}</span>
      </span>
      <span className="split-card-art" aria-hidden="true">
        {art.map((url, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: up to three pictures in a fixed order
          // biome-ignore lint/performance/noImgElement: Collector Crypt's own card image
          <img key={i} className="split-card-slab" src={url} alt="" />
        ))}
      </span>
    </Link>
  );
}
