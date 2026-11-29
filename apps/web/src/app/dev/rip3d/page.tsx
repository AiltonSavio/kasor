// DEV ONLY: the 3D rip with fixed data, for each pack colour. Query: pack=25|50|100|250|1000, rarity=Common|Uncommon|Rare|Epic,
// delay=<ms the Card is late>, paid=<ms the payment takes> (the pack cannot be torn until then; with it the steps show),
// wallet=<name> (a real wallet's name asks for the approval), from=1 (the pack arrives from where a carousel pack would be),
// auto=1 starts at once, bar=0 hides the controls, stats=1 prints frame times, motion=reduce and webgl=off try the
// fallbacks, remote=1 loads the Card image from Collector Crypt through the app's image route.
"use client";

import { notFound, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RevealScreen } from "@/components/RevealScreen";
import { type FrameStats, preloadRip3D, Rip3D, type RipCard } from "@/components/rip3d/Rip3D";
import type { Reveal } from "@/lib/flow";
import { accentFor } from "@/lib/packs";
import type { PurchaseStage } from "@/lib/rip3d/words";
import { ripDetails } from "@/lib/ripDetails";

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
  const [stage, setStage] = useState<PurchaseStage | undefined>();
  const [finished, setFinished] = useState(false);
  const stats = useRef<FrameStats>({ frameMs: [], sceneMs: [], samples: [] });
  const [report, setReport] = useState("");
  const reduced = q.get("motion") === "reduce";
  const showBar = q.get("bar") !== "0";
  const imageUrl = q.get("remote") === "1" ? REMOTE : "/slab-glimmer-otter.webp";
  const rarity = q.get("rarity") ?? "Common";
  const paid = q.get("paid") === null ? undefined : Number(q.get("paid"));
  const from = useMemo(() => {
    if (q.get("from") !== "1" || typeof window === "undefined") return undefined;
    const width = window.innerWidth * 0.44;
    return {
      left: (window.innerWidth - width) / 2,
      top: window.innerHeight * 0.2,
      width,
      height: width / 0.6,
    };
  }, [q]);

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
        rarity,
      },
    }),
    [price, imageUrl, rarity],
  );

  const start = useCallback(() => {
    stats.current = { frameMs: [], sceneMs: [], samples: [] };
    (window as unknown as { __ripStats?: unknown }).__ripStats = stats.current;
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

  // The payment takes `paid` ms, then Collector Crypt opens the pack; the Card is handed over when it arrives.
  useEffect(() => {
    if (run === 0 || paid === undefined) return setStage(undefined);
    setStage("paying");
    const t = setTimeout(() => setStage("opening"), paid);
    return () => clearTimeout(t);
  }, [run, paid]);

  // The Card arrives `delay` ms after the pack was chosen, as it does in the real flow.
  useEffect(() => {
    if (run === 0) return;
    // Year and condition are printed on the local slab. The remote image is a transport fixture.
    const details: RipCard["details"] =
      imageUrl === REMOTE
        ? []
        : [
            { label: "Year", value: "2026" },
            { label: "Condition", value: "Gem MT 10" },
            ...ripDetails([], reveal.card.rarity),
          ];
    const t = setTimeout(() => setCard({ ...reveal.card, details }), delay);
    return () => clearTimeout(t);
  }, [run, delay, imageUrl, reveal]);

  const accent = accentFor(price);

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
        <RevealScreen
          key={price}
          reveal={reveal}
          onKeep={() => {
            (window as unknown as { __kept?: number }).__kept =
              ((window as unknown as { __kept?: number }).__kept ?? 0) + 1;
          }}
          onSell={() => {}}
        />
      </div>

      {run === 0 || finished ? (
        <div className="rip3d-dev-rest">
          <button type="button" className="btn primary rip" onClick={start}>
            {finished ? "Rip again" : `Rip · $${price}`}
          </button>
        </div>
      ) : null}

      {run > 0 && !finished ? (
        <Rip3D
          key={run}
          price={price}
          accent={accent}
          card={card}
          stage={stage && card ? "delivered" : stage}
          walletName={q.get("wallet") ?? "Demo wallet"}
          from={from}
          reducedMotion={reduced}
          forceNoWebgl={q.get("webgl") === "off"}
          stats={stats.current}
          manual={q.get("manual") === "1"}
          getTickerText={() => document.querySelector<HTMLElement>(".stage .ring")?.dataset.ticker ?? ""}
          getSlabRect={() =>
            document.querySelector(".stage-slab .slab")?.getBoundingClientRect() ?? undefined
          }
          getFloorRect={() => document.querySelector(".stage .floor")?.getBoundingClientRect() ?? undefined}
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
