"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { hexToRgb } from "@/lib/carousel";
import { NETWORK } from "@/lib/config";
import { useGames } from "@/lib/data/games";
import { packPagesRead } from "@/lib/data/packPages";
import { gamesLine, type PageRead } from "@/lib/games/availability";
import { leaveForGames, restoreGamesFocus } from "@/lib/games/focus";
import type { QuestionPrices } from "@/lib/packSplit/types";
import { SPLIT_CARD_ART, splitCardArt, splitCardLine } from "@/lib/packSplit/view";
import { accentFor, type Pack } from "@/lib/packs";
import { gamesPath, splitPackPath } from "@/lib/routes";
import { Skeleton, SkLine } from "./Skeletons";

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
  const wantedKey = wanted && urls ? JSON.stringify(urls) : undefined;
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
  const unavailable = questions?.length === 0;
  const art = useSplitCardArt(pack.code, !unavailable);
  if (unavailable) return null;
  return <SplitCardView pack={pack} line={questions && splitCardLine(questions)} art={art} />;
}

type EntryProps = { mint: string; pack: Pack; page?: PageRead };
export function PlayTogether(props: EntryProps) {
  return NETWORK === "devnet" ? <GamesLink {...props} /> : null;
}

function GamesLink({ mint, pack, page }: EntryProps) {
  const link = useRef<HTMLAnchorElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const element = link.current;
    if (!element) return;
    restoreGamesFocus(element);
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
      rootMargin: "300px",
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const { games } = useGames(pack.code, page, { visible });
  const art = useSplitCardArt(pack.code, visible);
  return (
    <SplitCardView
      pack={pack}
      line={gamesLine(games)}
      art={art}
      games={{ href: gamesPath(mint, pack.code), link }}
    />
  );
}

export function SplitCardView({
  pack,
  line,
  art,
  games,
}: {
  pack?: Pack;
  line?: string;
  art?: readonly string[];
  games?: { href: string; link: React.Ref<HTMLAnchorElement> };
}) {
  const style = pack
    ? ({ "--split-accent": hexToRgb(accentFor(pack.price)).join(" ") } as React.CSSProperties)
    : undefined;
  const content = (
    <>
      <span className="split-card-light" aria-hidden="true" />
      <span className="split-card-text">
        <span className="split-card-title">{games ? "Play together" : "Split this pack"}</span>
        <span className="split-card-line">
          {line ?? (
            <>
              Seats from <SkLine width="2.8em" />
            </>
          )}
        </span>
      </span>
      <span className="split-card-art" aria-hidden="true">
        {art === undefined ? (
          <>
            <Skeleton className="split-card-slab" />
            <Skeleton className="split-card-slab" />
            <Skeleton className="split-card-slab" />
          </>
        ) : (
          art.map((url, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: up to three pictures in a fixed order
            // biome-ignore lint/performance/noImgElement: Collector Crypt's own card image
            <img key={i} className="split-card-slab" src={url} alt="" />
          ))
        )}
      </span>
      {games && (
        <span className="split-card-arrow" aria-hidden="true">
          ›
        </span>
      )}
    </>
  );
  return pack && line ? (
    <Link
      ref={games?.link}
      href={games?.href ?? splitPackPath(pack.code)}
      onNavigate={
        games
          ? () => {
              leaveForGames(games.href);
              const url = new URL(window.location.href);
              if (url.searchParams.get("pack") !== pack.code) {
                url.searchParams.set("pack", pack.code);
                window.history.replaceState(null, "", url);
              }
            }
          : undefined
      }
      className="split-card"
      style={style}
    >
      {content}
    </Link>
  ) : (
    <div
      className="split-card"
      style={style}
      role="status"
      aria-label="Loading split options"
      aria-busy="true"
    >
      {content}
    </div>
  );
}
