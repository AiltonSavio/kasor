"use client";

import { notFound } from "next/navigation";
import { use, useEffect, useMemo, useState } from "react";
import { centreOffset, guideEdges } from "@/app/dev/guide/guideCentre";
import { GuideStory } from "@/components/GuideStory";
import { useHidden } from "@/components/useHidden";
import { DECLARED_LIMITS } from "@/lib/borrow";
import type { GuideEnd, StoryId } from "@/lib/guideState";
import { storySteps } from "@/lib/guideStories";

type Measured = {
  step: number;
  offset: number;
  titleLines: number;
  titleFits: boolean;
  clear: boolean;
  overflows: boolean;
  reachable: boolean;
  nextTop: number;
  viewport: string;
  scene: boolean;
};

async function measureStep(step: number): Promise<Measured | undefined> {
  const dialog = document.querySelector("dialog.story[open]");
  if (!dialog) return undefined;
  await document.fonts.ready;
  await Promise.all([...dialog.querySelectorAll("img")].map((img) => img.decode().catch(() => undefined)));
  for (const a of dialog.getAnimations({ subtree: true })) a.finish();
  const edges = guideEdges(dialog);
  const title = dialog.querySelector(".story-title");
  if (!edges || !title) return undefined;
  const lineHeight = Number.parseFloat(getComputedStyle(title).lineHeight);
  const body = dialog.querySelector<HTMLElement>(".story-body");
  const block = dialog.querySelector(".story-block");
  if (!body || !block) return undefined;
  const overflows = body.scrollHeight > body.clientHeight + 1;
  const box = body.getBoundingClientRect();
  body.scrollTop = 0;
  const topSeen = block.getBoundingClientRect().top >= box.top - 0.5;
  body.scrollTop = body.scrollHeight;
  const bottomSeen = block.getBoundingClientRect().bottom <= box.bottom + 0.5;
  body.scrollTop = 0;
  const head = dialog.querySelector(".story-head")?.getBoundingClientRect().bottom ?? 0;
  return {
    step,
    offset: Math.round(centreOffset(edges) * 10) / 10,
    titleLines: Math.round(title.getBoundingClientRect().height / lineHeight),
    titleFits: title.scrollWidth <= body.clientWidth,
    clear: [...dialog.querySelectorAll(".story-block *")].every((el) => {
      const r = el.getBoundingClientRect();
      return r.height === 0 || (r.top >= head - 0.5 && r.bottom <= edges.nextTop + 0.5);
    }),
    overflows,
    reachable: box.top >= head - 0.5 && box.bottom <= edges.nextTop + 0.5 && topSeen && bottomSeen,
    nextTop: Math.round(edges.nextTop),
    viewport: `${innerWidth}x${innerHeight}`,
    scene: !!dialog.querySelector(".story-body.scene"),
  };
}

export function DevGuide({ story, params }: { story: StoryId; params: Promise<{ step: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const hidden = useHidden();
  const at = Number(use(params).step) - 1;
  const total = useMemo(() => storySteps(story)(DECLARED_LIMITS).length, [story]);
  useEffect(() => {
    let live = true;
    const painted = ["/vault/spot.webp", "/vault/brass.webp"].map((src) => {
      const img = new Image();
      img.src = src;
      return img.decode().catch(() => undefined);
    });
    void (async () => {
      await document.fonts.ready;
      await Promise.all(painted);
      await new Promise((r) => requestAnimationFrame(r));
      const imgs = [...document.querySelectorAll("dialog.story img")] as HTMLImageElement[];
      await Promise.all(imgs.map((img) => img.decode().catch(() => undefined)));
      if (live) document.documentElement.dataset.guideReady = "1";
    })();
    return () => {
      live = false;
      delete document.documentElement.dataset.guideReady;
    };
  }, []);

  useEffect(() => {
    (window as { measureGuide?: () => Promise<Measured | undefined> }).measureGuide = () =>
      measureStep(at + 1);
  }, [at]);
  const [measure, setMeasure] = useState(false);
  const [ended, setEnded] = useState<GuideEnd>();
  const [results, setResults] = useState<Measured[]>();
  useEffect(() => setMeasure(new URLSearchParams(location.search).has("measure")), []);

  useEffect(() => {
    if (!measure) return;
    let stop = false;
    void (async () => {
      const out: Measured[] = [];
      for (let i = at; i < total && !stop; i++) {
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const m = await measureStep(i + 1);
        if (m) out.push(m);
        if (i < total - 1) document.querySelector<HTMLButtonElement>(".story-next")?.click();
      }
      if (!stop) setResults(out);
    })();
    return () => {
      stop = true;
    };
  }, [measure, at, total]);

  if (hidden.includes(story === "split" ? "split" : "borrow")) notFound();
  if (!(at >= 0 && at < total)) notFound();
  if (results)
    return (
      <main style={{ padding: 20 }}>
        <pre id="guide-measure" style={{ fontSize: 15, lineHeight: 1.5 }}>
          {results
            .map(
              (r) =>
                `step ${r.step}: ${r.offset > 0 ? "+" : ""}${r.offset} px, title ${r.titleLines} line${r.titleFits ? "" : " TOO WIDE"}${r.overflows ? (r.reachable ? " scrolls" : " CUT OFF") : r.clear ? "" : " OVERLAPS"}, Next at ${r.nextTop}`,
            )
            .join("\n")}
          {`\n${results[0]?.viewport ?? ""}`}
        </pre>
        <script id="guide-measure-json" type="application/json">
          {JSON.stringify(results)}
        </script>
      </main>
    );
  if (ended) return <p id="guide-ended">{ended}</p>;
  return (
    <GuideStory
      story={story}
      purchase={story === "borrow"}
      startAt={at}
      limits={DECLARED_LIMITS}
      onAllGuides={story === "borrow" ? undefined : () => setEnded("skipped")}
      onEnd={setEnded}
    />
  );
}
