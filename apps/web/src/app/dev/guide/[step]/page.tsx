// DEV ONLY: How it works open on one step (1 to 6) as before a first purchase, for the approved screenshots, the layout check
// (scripts/check-guide.mjs) and the phone. `?measure` walks all six steps from the one given and then lists, per step, how
// far its content sits from the middle of the space between the progress bar and Next (ticket 50 allows 24 px). The figures
// are the network's declared Config, not a live read, so the approved screenshots do not depend on the chain.
"use client";

import { notFound } from "next/navigation";
import { use, useEffect, useState } from "react";
import { GuideStory } from "@/components/GuideProvider";
import { DECLARED_LIMITS } from "@/lib/borrow";
import { centreOffset, guideEdges } from "@/lib/guideCentre";
import type { GuideEnd } from "@/lib/guideState";
import { GUIDE_STEPS } from "@/lib/guideSteps";

type Measured = {
  step: number;
  offset: number;
  titleLines: number;
  /** The title is one line by design (no wrap): it must also fit inside the page's column. */
  titleFits: boolean;
  /** Nothing of the step (a seal or a tag that stands out of its box included) reaches the head row or Next. */
  clear: boolean;
  nextTop: number;
  viewport: string;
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
  return {
    step,
    offset: Math.round(centreOffset(edges) * 10) / 10,
    titleLines: Math.round(title.getBoundingClientRect().height / lineHeight),
    titleFits: title.scrollWidth <= (dialog.querySelector(".story-body")?.clientWidth ?? innerWidth),
    clear: [...dialog.querySelectorAll(".story-block *")].every((el) => {
      const r = el.getBoundingClientRect();
      const head = dialog.querySelector(".story-head")?.getBoundingClientRect().bottom ?? 0;
      return r.height === 0 || (r.top >= head - 0.5 && r.bottom <= edges.nextTop + 0.5);
    }),
    nextTop: Math.round(edges.nextTop),
    viewport: `${innerWidth}x${innerHeight}`,
  };
}

export default function Page({ params }: { params: Promise<{ step: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const at = Number(use(params).step) - 1;
  const [measure, setMeasure] = useState(false);
  const [ended, setEnded] = useState<GuideEnd>();
  const [results, setResults] = useState<Measured[]>();
  useEffect(() => setMeasure(new URLSearchParams(location.search).has("measure")), []);

  useEffect(() => {
    if (!measure) return;
    let stop = false;
    void (async () => {
      const out: Measured[] = [];
      for (let i = at; i < GUIDE_STEPS.length && !stop; i++) {
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const m = await measureStep(i + 1);
        if (m) out.push(m);
        if (i < GUIDE_STEPS.length - 1) document.querySelector<HTMLButtonElement>(".story-next")?.click();
      }
      if (!stop) setResults(out);
    })();
    return () => {
      stop = true;
    };
  }, [measure, at]);

  if (!(at >= 0 && at < GUIDE_STEPS.length)) notFound();
  if (results)
    return (
      <main style={{ padding: 20 }}>
        <pre id="guide-measure" style={{ fontSize: 15, lineHeight: 1.5 }}>
          {results
            .map(
              (r) =>
                `step ${r.step}: ${r.offset > 0 ? "+" : ""}${r.offset} px, title ${r.titleLines} line${r.titleFits ? "" : " TOO WIDE"}${r.clear ? "" : " OVERLAPS"}, Next at ${r.nextTop}`,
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
  return <GuideStory purchase startAt={at} limits={DECLARED_LIMITS} onEnd={setEnded} />;
}
