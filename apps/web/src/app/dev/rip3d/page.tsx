"use client";

import { notFound, useSearchParams } from "next/navigation";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/Button";
import { OwnedScreen } from "@/components/OwnedScreen";
import { slabOnScreen } from "@/components/RipOverlay";
import {
  type FrameStats,
  preloadRip3D,
  Rip3D,
  type Rip3DProps,
  type RipCard,
} from "@/components/rip3d/Rip3D";
import type { Reveal } from "@/lib/flow";
import { LENDING_OFF } from "@/lib/lendingOn";
import { accentFor } from "@/lib/packs";
import { POUCH_PRICES } from "@/lib/pouches";
import { cardRarity } from "@/lib/rarity";
import type { PurchaseStage } from "@/lib/rip3d/words";
import { ripDetails } from "@/lib/ripDetails";
import { useRibbonForScene } from "@/lib/useRibbonTape";
import { DEMO_WALLET_NAME } from "@/lib/wallet/names";
import { InspectionFixture } from "../InspectionFixture";
import "./controls.css";

const Cinema = process.env.NODE_ENV === "development" ? lazy(() => import("./Cinema")) : null;
const Archive = process.env.NODE_ENV === "development" ? lazy(() => import("./Study")) : null;

const REMOTE = "https://dq63y5568o1bp.cloudfront.net/kCmDgMM37Sy2GvEgwZUB-xTKigGw9B7CK0raY6E9jpc";

function Dev() {
  if (process.env.NODE_ENV === "production") notFound();
  const q = useSearchParams();
  // `?logoUrl=<address>` wears a remote logo, as a token's Pack does; `?landing=<ms>` has the Card's screen ready
  // that long after the rip starts, before the Card that `?delay=<ms>` brings.
  // `?token=<mint>` prints that token's ribbon, as a rip from its page does; without it, Kasor's wordmark.
  const getRibbon = useRibbonForScene(q.get("token") ?? undefined);
  const Study = q.get("round") === "1" ? Archive : Cinema;
  const [price, setPrice] = useState(Number(q.get("pack")) || 50);
  const [delay, setDelay] = useState(Number(q.get("delay")) || 0);
  const [run, setRun] = useState(0);
  const [card, setCard] = useState<RipCard | undefined>();
  const [landed, setLanded] = useState(false);
  const [handedOver, setHandedOver] = useState(false);
  const [stage, setStage] = useState<PurchaseStage | undefined>();
  const [finished, setFinished] = useState(false);
  const stats = useRef<FrameStats>({ frameMs: [], sceneMs: [], samples: [] });
  const [report, setReport] = useState("");
  const reduced = q.get("motion") === "reduce";
  const compare = !!Study && q.has("study");
  const showBar = !compare && q.get("bar") !== "0";
  const imageUrl = q.has("missing") ? "" : q.get("remote") === "1" ? REMOTE : "/slab-glimmer-otter.webp";
  const noDetails = q.get("details") === "0";
  const rarity = noDetails ? undefined : (q.get("rarity") ?? "Common");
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
    if (compare || q.get("auto") === "1") start();
  }, [q, start, compare]);

  useEffect(() => {
    if (run === 0 || paid === undefined) return setStage(undefined);
    setStage("paying");
    const t = setTimeout(() => setStage("opening"), paid);
    return () => clearTimeout(t);
  }, [run, paid]);

  const landing = q.get("landing");
  useEffect(() => {
    setLanded(false);
    if (run === 0 || landing === null) return;
    const t = setTimeout(() => setLanded(true), Number(landing));
    return () => clearTimeout(t);
  }, [run, landing]);

  useEffect(() => {
    if (run === 0) return;
    const details: RipCard["details"] =
      noDetails || imageUrl === REMOTE
        ? []
        : [
            { label: "Year", value: "2026" },
            { label: "Condition", value: "Gem MT 10" },
            ...ripDetails([], cardRarity(reveal.card, undefined)),
          ];
    const t = setTimeout(() => setCard({ ...reveal.card, details }), delay);
    return () => clearTimeout(t);
  }, [run, delay, imageUrl, reveal, noDetails]);

  const accent = accentFor(price);

  const runStats = stats.current;
  const done = () => {
    // The previous fade can finish after the player has already chosen Replay.
    if (runStats !== stats.current) return;
    setFinished(true);
    const f = runStats.frameMs.slice(3);
    const sc = runStats.sceneMs.slice(3);
    const pct = (a: number[], p: number) =>
      [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) * p)]?.toFixed(1);
    if (f.length) {
      setReport(
        `frames ${f.length}  frame ms p50 ${pct(f, 0.5)} p95 ${pct(f, 0.95)} max ${pct(f, 1)}\nscene.frame() ms p50 ${pct(sc, 0.5)} p95 ${pct(sc, 0.95)} max ${pct(sc, 1)}`,
      );
    }
  };

  const rip: Rip3DProps = {
    price: price,
    accent: accent,
    card: card,
    landingReady: landed,
    expectImage: imageUrl,
    sealImage: q.get("logoUrl") ?? (q.get("logo") ? `/dev/token-logos/${q.get("logo")}.png` : undefined),
    sealName: q.get("logo") ?? undefined,
    // `?ribbon=hide` winds none; `?back=<image>|none` sets the Card's back, as an App's checkout choices do.
    ribbon: q.get("ribbon") !== "hide",
    back: q.get("back") === "none" ? null : (q.get("back") ?? undefined),
    stage: stage && card ? "delivered" : stage,
    walletName: q.get("wallet") ?? DEMO_WALLET_NAME,
    from: from,
    reducedMotion: reduced,
    forceNoWebgl: q.get("webgl") === "off",
    stats: runStats,
    manual: q.get("manual") === "1",
    getRibbon,
    getSlabRect: () => slabOnScreen(reveal.card.address)?.getBoundingClientRect(),
    onHandOver: () => setHandedOver(true),
    onDone: done,
  };
  return (
    <>
      {showBar ? (
        <div className="rip3d-dev-bar">
          {POUCH_PRICES.map((p) => (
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
        <InspectionFixture key={price} reveal={reveal}>
          <OwnedScreen
            canAct
            justRipped
            lending={LENDING_OFF}
            reveal={reveal}
            onKeep={() => {
              (window as unknown as { __kept?: number }).__kept =
                ((window as unknown as { __kept?: number }).__kept ?? 0) + 1;
            }}
            onSell={() => {}}
          />
        </InspectionFixture>
      </div>

      {!compare && (run === 0 || finished) ? (
        <div className="rip3d-dev-rest">
          <Button variant="primary" className="rip" onClick={start}>
            {finished ? "Rip again" : `Rip · $${price}`}
          </Button>
        </div>
      ) : null}

      {Study && compare && run > 0 ? (
        <Study
          initial={q.get("study")}
          replay={start}
          run={run}
          finished={finished}
          imageUrl={imageUrl}
          rip={rip}
        />
      ) : run > 0 && !finished ? (
        <Rip3D key={run} {...rip} />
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
