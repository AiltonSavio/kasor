// DEV ONLY: the 3D rip with fixed data, for each pack colour. Query: pack=25|50|100|250|1000, delay=<ms the Card is late>,
// auto=1 starts at once, bar=0 hides the controls, stats=1 prints frame times, motion=reduce and webgl=off try the
// fallbacks, remote=1 loads the Card image from Collector Crypt through the app's image route.
"use client";

import { notFound, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RevealScreen } from "@/components/RevealScreen";
import { type FrameStats, preloadRip3D, Rip3D, type RipCard, restPlace } from "@/components/rip3d/Rip3D";
import type { Reveal } from "@/lib/flow";
import { packArtFor } from "@/lib/packArt";
import { accentFor } from "@/lib/packs";

const PRICES = [25, 50, 100, 250, 1000];
const REMOTE = "https://dq63y5568o1bp.cloudfront.net/kCmDgMM37Sy2GvEgwZUB-xTKigGw9B7CK0raY6E9jpc";

function Dev() {
  if (process.env.NODE_ENV === "production") notFound();
  const q = useSearchParams();
  const [price, setPrice] = useState(Number(q.get("pack")) || 50);
  const [delay, setDelay] = useState(Number(q.get("delay")) || 0);
  const [run, setRun] = useState(0);
  const [card, setCard] = useState<RipCard | undefined>();
  const [handedOver, setHandedOver] = useState(false);
  const [finished, setFinished] = useState(false);
  const stats = useRef<FrameStats>({ frameMs: [], sceneMs: [] });
  const [report, setReport] = useState("");
  const reduced = q.get("motion") === "reduce";
  const showBar = q.get("bar") !== "0";
  const imageUrl = q.get("remote") === "1" ? REMOTE : "/slab-glimmer-otter.webp";

  const reveal: Reveal = useMemo(
    () => ({
      packType: `onepiece_${price}`,
      buyback: 51_000_000n,
      buybackEndsAt: undefined,
      card: {
        address: "HUVJkViaA5Ak6QGW34GJ4utvawfhYf54vcYBBkNM8C9V",
        name: "Glimmer Otter",
        imageUrl,
        insuredValue: 35,
        rarity: "Common",
      },
    }),
    [price, imageUrl],
  );

  const start = useCallback(() => {
    stats.current = { frameMs: [], sceneMs: [] };
    setReport("");
    setCard(undefined);
    setHandedOver(false);
    setFinished(false);
    setRun((n) => n + 1);
  }, []);

  useEffect(() => {
    preloadRip3D().catch(() => undefined);
    if (q.get("auto") === "1") start();
  }, [q, start]);

  // The Card arrives `delay` ms after the pack was chosen, as it does in the real flow.
  useEffect(() => {
    if (run === 0) return;
    const t = setTimeout(() => setCard({ imageUrl, name: "Glimmer Otter" }), delay);
    return () => clearTimeout(t);
  }, [run, delay, imageUrl]);

  const [place, setPlace] = useState(restPlace(390, 844));
  useEffect(() => {
    const at = () => setPlace(restPlace(window.innerWidth, window.innerHeight));
    at();
    window.addEventListener("resize", at);
    return () => window.removeEventListener("resize", at);
  }, []);
  const accent = accentFor(price);
  const art = packArtFor(price);
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(accent.slice(i, i + 2), 16));

  const done = () => {
    setFinished(true);
    const f = stats.current.frameMs.slice(3);
    const sc = stats.current.sceneMs.slice(3);
    const pct = (a: number[], p: number) =>
      [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) * p)]?.toFixed(1);
    if (f.length) {
      setReport(
        `frames ${f.length}  frame ms p50 ${pct(f, 0.5)} p95 ${pct(f, 0.95)} max ${pct(f, 1)}\nscene.frame() ms p50 ${pct(sc, 0.5)} p95 ${pct(sc, 0.95)} max ${pct(sc, 1)}`,
      );
    }
  };

  return (
    <>
      {showBar ? (
        <div className="rip3d-dev-bar">
          {PRICES.map((p) => (
            <button key={p} type="button" aria-pressed={p === price} onClick={() => setPrice(p)}>
              ${p}
            </button>
          ))}
          <select
            value={delay}
            onChange={(e) => setDelay(Number(e.target.value))}
            aria-label="Card arrives after"
          >
            <option value={0}>Card at once</option>
            <option value={2500}>Card after 2.5 s</option>
            <option value={7000}>Card after 7 s</option>
          </select>
          <button type="button" onClick={start}>
            Replay
          </button>
        </div>
      ) : null}

      <div style={handedOver ? undefined : { visibility: "hidden", height: "100dvh", overflow: "hidden" }}>
        <RevealScreen key={price} reveal={reveal} onKeep={() => {}} onSell={() => {}} />
      </div>

      {run === 0 || finished ? (
        <div className="rip3d-dev-rest">
          <div
            className="rip3d-glow"
            style={{
              background: `radial-gradient(closest-side at 50% 46%, rgba(${r},${g},${b},0.5), rgba(${r},${g},${b},0.16) 55%, rgba(${r},${g},${b},0) 100%)`,
              left: place.x - place.width * 1.9,
              top: place.y - place.width * 1.9,
              width: place.width * 3.8,
              height: place.width * 3.8,
              display: run === 0 ? "block" : "none",
            }}
          />
          {run === 0 && art ? (
            // biome-ignore lint/performance/noImgElement: static pack art
            <img
              className="rip3d-flat"
              src={art}
              alt=""
              style={{
                left: place.x - place.width / 2,
                top: place.y - place.width * (1000 / 600) * 0.5,
                width: place.width,
              }}
            />
          ) : null}
          {run === 0 ? (
            <button type="button" className="btn primary rip" onClick={start}>
              Rip · ${price}
            </button>
          ) : null}
        </div>
      ) : null}

      {run > 0 && !finished ? (
        <Rip3D
          key={run}
          price={price}
          accent={accent}
          card={card}
          reducedMotion={reduced}
          forceNoWebgl={q.get("webgl") === "off"}
          stats={stats.current}
          manual={q.get("manual") === "1"}
          getSlabRect={() =>
            document.querySelector(".stage-slab .slab")?.getBoundingClientRect() ?? undefined
          }
          onHandOver={() => setHandedOver(true)}
          onDone={done}
        />
      ) : null}
      {q.get("stats") === "1" ? <pre className="rip3d-dev-stats">{report}</pre> : null}
    </>
  );
}

export default function Page() {
  return (
    <Suspense>
      <Dev />
    </Suspense>
  );
}
