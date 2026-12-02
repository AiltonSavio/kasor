// DEV ONLY: How it works open on one step of one story (Borrow at /dev/guide/<n>, the others at /dev/guide/<story>/<n>; ticket
// 104), Borrow as before a first purchase and the others as offered on a first visit, for the approved screenshots, the layout check
// (scripts/check-guide.mjs) and the phone. `?measure` walks every step of the story from the one given and then lists, per step, how
// far its content sits from the middle of the space between the progress bar and Next (ticket 50 allows 24 px), or, for a step
// taller than that space, whether it scrolls with both its ends reachable. The figures
// are the network's declared Config, not a live read, so the approved screenshots do not depend on the chain.
"use client";

import { notFound } from "next/navigation";
import { use, useEffect, useMemo, useState } from "react";
import { GuideStory } from "@/components/GuideProvider";
import { DECLARED_LIMITS } from "@/lib/borrow";
import { centreOffset, guideEdges } from "@/lib/guideCentre";
import type { GuideEnd, StoryId } from "@/lib/guideState";
import { storySteps } from "@/lib/guideStories";

type Measured = {
  step: number;
  offset: number;
  titleLines: number;
  /** The title is one line by design (no wrap): it must also fit inside the page's column. */
  titleFits: boolean;
  /** Nothing of the step (a seal or a tag that stands out of its box included) reaches the head row or Next. */
  clear: boolean;
  /** The step is taller than the space between the head row and Next (a phone on its side): it scrolls there instead. */
  overflows: boolean;
  /** Scrolled to its top and to its bottom, the whole step can be seen between the head row and Next. */
  reachable: boolean;
  nextTop: number;
  viewport: string;
  /** A scene step (ticket 104): its words stand under the plate, above Next, not in the middle. */
  scene: boolean;
};

/** Waits for the step's art and fonts, ends its entrance, and measures it. */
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
    // the scrolling box itself sits between the head row and Next, and both ends of the step can be scrolled into it
    reachable: box.top >= head - 0.5 && box.bottom <= edges.nextTop + 0.5 && topSeen && bottomSeen,
    nextTop: Math.round(edges.nextTop),
    viewport: `${innerWidth}x${innerHeight}`,
    scene: !!dialog.querySelector(".story-body.scene"),
  };
}

/** A dev page's story and step, from its route's params. */
export function DevGuide({ story, params }: { story: StoryId; params: Promise<{ step: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const at = Number(use(params).step) - 1;
  const total = useMemo(() => storySteps(story)(DECLARED_LIMITS).length, [story]);
  // the approved screenshots wait for this mark (ui-baseline.json): the fonts, the step's images and the two images its CSS
  // paints (the beam, the brass) are ready, so a screenshot never catches the step half drawn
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

  // for scripts/check-guide.mjs: the open step, measured after it has changed the page (its 120% text pass)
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
  // Borrow is shown as before a first purchase (with Skip); the other stories as offered on a first visit (no Skip)
  return (
    <GuideStory
      story={story}
      purchase={story === "borrow"}
      startAt={at}
      limits={DECLARED_LIMITS}
      onEnd={setEnded}
    />
  );
}
