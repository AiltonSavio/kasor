"use client";

import Link from "next/link";
import { type ReactNode, useEffect, useLayoutEffect, useState } from "react";
import { hexToRgb } from "@/lib/carousel";
import { getSplitPrices } from "@/lib/packSplit/client";
import type { QuestionPrices } from "@/lib/packSplit/types";
import { accentFor, type Pack } from "@/lib/packs";
import { HOME } from "@/lib/routes";
import { Button } from "./Button";
import { PackArt } from "./PackArt";
import { PackBorrow } from "./PackBorrow";
import { PackFacts } from "./PackFacts";
import { PackTabs } from "./PackTabs";
import { PinnedBar } from "./PinnedBar";
import { type RipOffer, RipRefusal } from "./RipRefusal";
import { preloadRip3D } from "./rip3d/Rip3D";
import { Segmented } from "./Segmented";
import { SiteHeader } from "./SiteHeader";
import { PackPageSkeleton } from "./Skeletons";
import { SplitPanel } from "./SplitPanel";
import { VaultStage } from "./VaultStage";

export type PackDetailProps = {
  pack: Pack | undefined;
  loading: boolean;
  rip: { label: string; disabled: boolean; hint?: ReactNode; onRip: (pack: Pack) => void };
  error?: string;
  /** A machine's refusal before any payment: the only message the missing-pack slot shows. */
  refusal?: string;
  offer?: RipOffer;
};

/** One pack on its own screen: back arrow, title, the large pack and its Rip button, what's inside. A phone pins the button to the bottom; a wide window keeps it in the page and moves a compact one to the top bar once it has scrolled away. */
export function PackDetailScreen({ pack, loading, rip, error, refusal, offer }: PackDetailProps) {
  const [hero, setHero] = useState<HTMLDivElement | null>(null);
  const [page, setPage] = useState<HTMLDivElement | null>(null);
  const [heroSeen, setHeroSeen] = useState(true);
  // ticket 77: rip the pack alone, or split it with other Players; a link with ?split opens on Split
  const [mode, setMode] = useState<"rip" | "split">("rip");
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("split")) setMode("split");
  }, []);
  // the switch shows only where Pack Splits run (devnet, with the server's lane) and this pack has questions to split on
  const [splitQuestions, setSplitQuestions] = useState<QuestionPrices[]>([]);
  const code = pack?.code;
  useEffect(() => {
    setSplitQuestions([]);
    if (!code) return;
    let live = true;
    getSplitPrices(code).then(
      (q) => live && setSplitQuestions(q),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [code]);
  const canSplit = splitQuestions.length > 0;
  const splitting = mode === "split" && canSplit;
  // On a wide window the Rip button sits under the pack; once it has scrolled away, a compact one appears in the top bar.
  useEffect(() => {
    if (!hero) return;
    const watcher = new IntersectionObserver(([entry]) => setHeroSeen(entry?.isIntersecting ?? true));
    watcher.observe(hero);
    return () => watcher.disconnect();
  }, [hero]);
  // The pack's size follows the room the first screen leaves it: how far down the stage starts, and how tall the action block is
  // (the pinned bar on a phone, the block in the page on a wide window). Both depend on the width and the text, not on the window's height.
  useLayoutEffect(() => {
    if (!page || !pack) return;
    const stage = page.querySelector<HTMLElement>(".pack-stage");
    if (!stage) return;
    const measure = () => {
      const top = stage.getBoundingClientRect().top + window.scrollY;
      const actions = [".rip-bar", ".rip-hero"].map((sel) => page.querySelector<HTMLElement>(sel));
      const shown = actions.find((el) => el && el.getBoundingClientRect().height > 0);
      page.style.setProperty("--stage-top", `${Math.ceil(top)}px`);
      page.style.setProperty("--action-h", `${Math.ceil(shown?.getBoundingClientRect().height ?? 0)}px`);
    };
    measure();
    const watcher = new ResizeObserver(measure);
    for (const el of [page, ...page.querySelectorAll<HTMLElement>(".rip-bar, .rip-hero, .pack-title")]) {
      watcher.observe(el);
    }
    return () => watcher.disconnect();
  }, [page, pack]);
  // A rip is likely from here: fetch the 3D code now so the rip does not wait for it (it stays out of every other screen's bundle).
  useEffect(() => {
    if (!pack || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    preloadRip3D().catch(() => undefined);
  }, [pack]);
  const ripControl = pack ? (
    <>
      <RipRefusal error={error} offer={offer} />
      {rip.hint}
      <Button variant="primary" className="rip" disabled={rip.disabled} onClick={() => rip.onRip(pack)}>
        {rip.label}
      </Button>
    </>
  ) : null;
  return (
    <div className="page pack-page" ref={setPage}>
      <SiteHeader
        action={
          pack && !heroSeen && !splitting ? (
            <Button
              variant="primary"
              size="small"
              className="header-rip"
              disabled={rip.disabled}
              onClick={() => rip.onRip(pack)}
            >
              {rip.label}
            </Button>
          ) : undefined
        }
      />
      <div className="pack-page-bar">
        <Link href={HOME} className="back-arrow" aria-label="Back to the packs">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          </svg>
        </Link>
      </div>
      {pack ? (
        <main className={splitting ? "pack-page-main splitting" : "pack-page-main"}>
          <h1 className="pack-title">{pack.name}</h1>
          {canSplit ? (
            <Segmented
              label="Rip alone or split"
              className="pack-mode"
              value={mode}
              onChange={setMode}
              options={[
                { value: "rip", label: "Rip alone" },
                { value: "split", label: "Split" },
              ]}
            />
          ) : null}
          {splitting ? null : (
            <>
              <PackFacts pack={pack} />
              <PackBorrow pack={pack} />
            </>
          )}
          <VaultStage className="pack-stage" spotlight={false} glow={hexToRgb(accentFor(pack.price))}>
            <div className="pack-page-art">
              <PackArt pack={pack} accent={accentFor(pack.price)} />
            </div>
          </VaultStage>
          {splitting ? (
            <SplitPanel pack={pack} questions={splitQuestions} />
          ) : (
            <>
              <div className="rip-hero" ref={setHero}>
                {ripControl}
              </div>
              <PackTabs pack={pack} />
              <PinnedBar className="rip-bar">{ripControl}</PinnedBar>
            </>
          )}
        </main>
      ) : (
        <main className="pack-page-main">
          {loading ? (
            <PackPageSkeleton />
          ) : (
            <>
              {refusal ? (
                // The refused pack has left the list: its page keeps the reason and the next pack to try.
                <RipRefusal error={refusal} offer={offer} />
              ) : (
                <p className="packs-empty">This pack is not available right now.</p>
              )}
              <Button href={HOME}>Back to the packs</Button>
            </>
          )}
        </main>
      )}
    </div>
  );
}
