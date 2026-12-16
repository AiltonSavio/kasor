"use client";

import {
  type CSSProperties,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { packFaceUrl, tokenLogoImage } from "@/lib/packFace";
import type { TierKey } from "@/lib/packs";
import { cardTextureSrc } from "@/lib/rip3d/cardImage";
import type { Rect } from "@/lib/rip3d/handover";
import type { TapeContent } from "@/lib/rip3d/ring";
import {
  arrivalFrom,
  packPlace,
  reflectionOf,
  ripStage,
  STAGE_ARTS,
  STAGE_BLUR,
  type StageArtKey,
  stageArt,
  stillPlace,
} from "@/lib/rip3d/stage";
import { gestureOf } from "@/lib/rip3d/swipe";
import { ART_WAIT_MS, BURST_MS, detailAt, HOLD_AT_MS } from "@/lib/rip3d/timeline";
import { LATE_CARD_MS, type PurchaseStage, ripWords, tearableStage } from "@/lib/rip3d/words";
import { ripMark, ripSceneStep } from "@/lib/ripTiming";
import { Button, buttonClass } from "../Button";
import { PackFace } from "../PackArt";
import { useFullScreenFlow } from "../useNav";

type Entry = typeof import("./entry");

export const preloadRip3D = (): Promise<Entry> => {
  if (typeof window !== "undefined")
    preloadStageArt(stageArt({ width: window.innerWidth, height: window.innerHeight }).art);
  return import("./entry");
};

const stageArtAsked = new Set<StageArtKey>();
function preloadStageArt(art: StageArtKey): void {
  if (stageArtAsked.has(art) || typeof Image === "undefined") return;
  stageArtAsked.add(art);
  const { sharp, blurred } = STAGE_ARTS[art];
  for (const src of [sharp.door, sharp.glow, blurred.door, blurred.glow]) {
    const image = new Image();
    image.src = src;
    image.decode().catch(() => undefined);
  }
}

type Detail = { label: "Year" | "Condition" | "Rarity"; value: string; tier?: TierKey };
export type RipCard = { imageUrl?: string; name: string; details: readonly Detail[] };
export type FrameSample = {
  at: number;
  frameMs: number;
  updateMs: number;
  renderMs: number;
  phase: string;
  played: number;
  newPrograms: number;
  newTextures: number;
  newGeometries: number;
};
export type FrameStats = { frameMs: number[]; sceneMs: number[]; samples?: FrameSample[] };

export type Rip3DProps = {
  sealPath?: string;
  sealImage?: string;
  sealName?: string;
  /** False winds no ribbon round the Card. */
  ribbon?: boolean;
  /** The picture on the Card's back; null leaves it plain. Unset, the seal's picture is used. */
  back?: string | null;
  price: number;
  category?: string;
  accent: string;
  card: RipCard | undefined;
  /** The delivered Card's screen is up. A torn Pack still waits `ART_WAIT_MS` for the Card before the screen takes over. */
  landingReady?: boolean;
  expectImage?: string;
  getSlabRect: () => Rect | undefined;
  cardHref?: string;
  stage?: PurchaseStage;
  problem?: string;
  walletName?: string;
  from?: Rect;
  getRibbon?: () => TapeContent | undefined;
  onHandOver: () => void;
  onDone: () => void;
  reducedMotion?: boolean;
  forceNoWebgl?: boolean;
  stats?: FrameStats;
  manual?: boolean;
  study?: "current" | import("./rip-scene").OpeningStudy;
};

type Mode = "3d" | "fade";
type Scene = InstanceType<Entry["RipScene"]>;
const BACKDROP_FADE_MS = 300;
const CANVAS_FADE_MS = 160;
const ARRIVAL_MS = 520;
const ARRIVAL_EASE = "cubic-bezier(0.23, 1, 0.32, 1)";

export function Rip3D(p: Rip3DProps) {
  useFullScreenFlow("rip");
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const details = useRef<HTMLDivElement>(null);
  const ground = useRef<HTMLDivElement>(null);
  const flat = useRef<HTMLDivElement>(null);
  const reflection = useRef<HTMLDivElement>(null);
  const chrome = useRef<HTMLDivElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const sceneRef = useRef<Scene>(undefined);
  const latest = useRef(p);
  latest.current = p;
  const [still] = useState(
    () =>
      Boolean(p.reducedMotion) ||
      (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches),
  );
  const [mode, setMode] = useState<Mode>(() => (still || p.forceNoWebgl ? "fade" : "3d"));
  const [closing, setClosing] = useState(false);
  const [hinting, setHinting] = useState(true);
  const [sceneReady, setSceneReady] = useState(false);
  const [arrived, setArrived] = useState(() => !p.from || still);
  const [tornForMs, setTornForMs] = useState<number | null>(null);
  const opened = tornForMs !== null;
  const shown = useRef(false);
  const [skipped, setSkipped] = useState(false);
  const { price, category, sealImage, sealName, sealPath } = p;
  const backImage = p.back === undefined ? sealImage : (p.back ?? undefined);
  const cardReady = Boolean(p.card || p.landingReady);
  const paying = !tearableStage(p.stage);
  const waitingForCard = opened || (mode === "fade" && !still && !paying);
  useEffect(() => {
    if (!waitingForCard || cardReady) return;
    const timer = setTimeout(() => setTornForMs(LATE_CARD_MS), LATE_CARD_MS);
    return () => clearTimeout(timer);
  }, [waitingForCard, cardReady]);
  const missingArt = Boolean(p.card && !p.card.imageUrl);
  useEffect(() => {
    if (mode !== "3d" || !cardReady || paying) return;
    if (missingArt) return setMode("fade");
    if (sceneReady) return;
    // A stalled scene cannot accept a tear. Once ready, the release frame governs the fallback.
    const timer = setTimeout(() => {
      if (!sceneRef.current) setMode("fade");
    }, BURST_MS);
    return () => clearTimeout(timer);
  }, [mode, cardReady, missingArt, paying, sceneReady]);
  const finished = useRef(false);
  const [vw, setVw] = useState(() => (typeof window === "undefined" ? 390 : window.innerWidth));
  const [vh, setVh] = useState(() => (typeof window === "undefined" ? 844 : window.innerHeight));

  const closeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const done = useCallback(() => {
    if (closeTimer.current !== undefined) return;
    setClosing(true);
    closeTimer.current = setTimeout(() => latest.current.onDone(), CANVAS_FADE_MS + 40);
  }, []);
  useEffect(() => () => clearTimeout(closeTimer.current), []);
  const blurStage = useCallback((atOnce: boolean) => {
    ground.current?.classList.add("blurred");
    if (atOnce) ground.current?.classList.add("at-once");
  }, []);
  const handOver = useCallback(() => {
    if (finished.current) return;
    finished.current = true;
    root.current?.classList.add("handover");
    root.current?.setAttribute("inert", "");
    latest.current.onHandOver();
  }, []);

  const skip = useCallback(() => {
    if (!tearableStage(latest.current.stage) || finished.current) return;
    setSkipped(true);
    setMode("fade");
  }, []);
  useLayoutEffect(() => {
    if (!skipped || !cardReady || paying || finished.current) return;
    handOver();
    latest.current.onDone();
  }, [skipped, cardReady, paying, handOver]);
  useEffect(() => {
    if (mode !== "fade" || skipped || paying || !cardReady || (still && !opened) || finished.current) return;
    blurStage(true);
    const t = setTimeout(
      () => {
        handOver();
        done();
      },
      still ? 120 : 200,
    );
    return () => clearTimeout(t);
  }, [mode, skipped, paying, cardReady, handOver, done, blurStage, still, opened]);

  useEffect(() => {
    for (const art of Object.keys(STAGE_ARTS) as StageArtKey[]) preloadStageArt(art);
  }, []);

  useEffect(() => {
    const onResize = () => {
      setVw(window.innerWidth);
      setVh(window.innerHeight);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    if (mode !== "3d") return;
    const el = canvas.current;
    const rootEl = root.current;
    if (!el || !rootEl) return;
    let cancelled = false;
    let frameHandle = 0;
    let scene: Scene | undefined;
    let renderer: ReturnType<Entry["createRenderer"]> | undefined;
    let cleanup = () => {};
    let handPending = false;
    const fallBack = () => {
      if (cancelled) return;
      if (finished.current) done();
      else setMode("fade");
    };

    (async () => {
      let mod: Entry;
      let at = performance.now();
      const step = (name: string) => {
        const now = performance.now();
        ripSceneStep(name, now - at);
        at = now;
      };
      try {
        mod = await preloadRip3D();
        if (cancelled) return;
        step("code");
        const [face, backLogo] = await Promise.all([
          packFaceUrl({ price, category, sealPath, sealImage, sealName }),
          backImage ? tokenLogoImage(backImage) : undefined,
        ]);
        if (cancelled) return;
        step("pack face");
        const pack = await mod.loadTexture(face);
        if (cancelled) return;
        step("pack texture");
        const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        renderer = mod.createRenderer(el);
        step("WebGL context");
        await frame();
        if (cancelled) return;
        const size = () => ({ width: window.innerWidth, height: window.innerHeight });
        scene = new mod.RipScene({
          deferWarm: true,
          study: latest.current.study === "current" ? undefined : latest.current.study,
          renderer,
          ...size(),
          textures: { packFront: pack.texture, packBack: pack.texture },
          accent: latest.current.accent,
          backLogo,
          ribbon: latest.current.ribbon !== false,
          getSlabRect: () => latest.current.getSlabRect(),
          getRibbon: () => latest.current.getRibbon?.(),
          font: getComputedStyle(document.body).fontFamily,
          onPhase: (phase) => {
            if (phase === "torn" || phase === "burst" || phase === "done") ripMark(phase);
            if (phase === "torn") setTornForMs(0);
            if (phase === "done") handPending = true;
            rootEl.dataset.phase = phase;
            if (phase !== "idle") setHinting(false);
          },
          onTearLine: (state) => {
            rootEl.dataset.tearLine = state;
            setHinting(state !== "gone");
          },
        });
        scene.setTearable(false);
      } catch (error) {
        console.error("rip3d: the scene could not start", error);
        return fallBack();
      }
      step("scene built");
      try {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        await scene.warmUp();
      } catch (error) {
        console.error("rip3d: the scene could not warm up", error);
        return fallBack();
      }
      if (cancelled) return;
      step("warm-up");
      ripSceneStep("of which held the page", scene.warmMs);
      const sc = scene;
      const rd = renderer;
      let handedAt: number | undefined;
      let virtual = 0;
      const fitView = () => {
        const { innerWidth: w, innerHeight: h } = window;
        rd.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        rd.setSize(w, h, false);
        sc.resize(w, h);
      };
      fitView();
      sceneRef.current = sc;
      setSceneReady(true);
      window.addEventListener("resize", fitView);
      const lost = (e: Event) => {
        e.preventDefault();
        fallBack();
      };
      el.addEventListener("webglcontextlost", lost);

      type Down = { id: number; x: number; y: number; swiping: boolean; moved: boolean };
      let down: Down | undefined;
      const press = (e: PointerEvent) =>
        sc.press(e.clientX / window.innerWidth, e.clientY / window.innerHeight);
      const onDown = (e: PointerEvent) => {
        if (down || e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
        rootEl.setPointerCapture?.(e.pointerId);
        down = { id: e.pointerId, x: e.clientX, y: e.clientY, swiping: false, moved: false };
        press(e);
      };
      const track = (d: Down, e: PointerEvent) => {
        const gesture = gestureOf(d, { x: e.clientX, y: e.clientY });
        if (gesture !== "tap") d.moved = true;
        if (!d.swiping && gesture === "swipe") {
          d.swiping = true;
          sc.swipeBegin(e.clientX - d.x, d.x / window.innerWidth);
        }
        if (d.swiping) sc.swipeMove(e.clientX / window.innerWidth);
      };
      const onMove = (e: PointerEvent) => {
        if (!down || down.id !== e.pointerId) return;
        track(down, e);
        press(e);
      };
      const onUp = (e: PointerEvent) => {
        if (!down || down.id !== e.pointerId) return;
        const d = down;
        down = undefined;
        track(d, e);
        sc.liftFinger();
        if (d.swiping) sc.swipeEnd();
        else if (!d.moved) sc.ripForPlayer();
      };
      const interrupt = () => {
        if (!down) return;
        down = undefined;
        sc.liftFinger();
        sc.cancelSwipe();
      };
      const onCancel = (e: PointerEvent) => {
        if (down?.id === e.pointerId) interrupt();
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") skip();
        if ((e.key === "Enter" || e.key === " ") && (e.target as HTMLElement) === rootEl) {
          e.preventDefault();
          sc.ripForPlayer();
        }
      };
      rootEl.addEventListener("pointerdown", onDown);
      rootEl.addEventListener("pointermove", onMove);
      rootEl.addEventListener("pointerup", onUp);
      rootEl.addEventListener("pointercancel", onCancel);
      rootEl.addEventListener("lostpointercapture", onCancel);
      window.addEventListener("resize", interrupt);
      window.addEventListener("blur", interrupt);
      window.addEventListener("keydown", onKey);
      cleanup = () => {
        window.removeEventListener("resize", fitView);
        el.removeEventListener("webglcontextlost", lost);
        rootEl.removeEventListener("pointerdown", onDown);
        rootEl.removeEventListener("pointermove", onMove);
        rootEl.removeEventListener("pointerup", onUp);
        rootEl.removeEventListener("pointercancel", onCancel);
        rootEl.removeEventListener("lostpointercapture", onCancel);
        window.removeEventListener("resize", interrupt);
        window.removeEventListener("blur", interrupt);
        window.removeEventListener("keydown", onKey);
      };

      let fadeStarted = false;
      let blurredAt: number | undefined;
      let blurFade = 0;
      let cardLoading: { url: string; texture: ReturnType<Entry["loadTexture"]> } | undefined;
      let cardSet: string | undefined;
      let cardFailed = false;
      let heldSince: number | undefined;
      let last = performance.now();
      let closed = false;
      const tick = (now: number) => {
        if (cancelled) return;
        if (document.hidden && !latest.current.manual) {
          frameHandle = requestAnimationFrame(tick);
          return;
        }
        const cur = latest.current;
        const frameMs = now - last;
        last = now;
        const wanted = cur.card?.imageUrl ?? cur.expectImage;
        if (wanted && cardLoading?.url !== wanted && !cardFailed) {
          const texture = mod.loadTexture(cardTextureSrc(wanted));
          texture.catch(() => undefined);
          cardLoading = { url: wanted, texture };
        }
        if (cur.card?.imageUrl && cardSet !== cur.card.imageUrl && cardLoading?.url === cur.card.imageUrl) {
          const imageUrl = cur.card.imageUrl;
          cardSet = imageUrl;
          const count = cur.card.details.length;
          cardLoading.texture
            .then((t) => {
              if (cancelled || cardSet !== imageUrl) return;
              sc.setCard(t.texture, t.width, t.height, count);
              ripMark("texture");
            })
            .catch(() => {
              cardFailed = true;
              fallBack();
            });
        }
        const t0 = performance.now();
        // The canvas stays visible from the start, as hiding and showing a WebGL canvas costs a long frame on a phone.
        if (shown.current) sc.update(now);
        const elapsed = sc.elapsedAfterTear;
        // A torn Pack holds for the Card's art and facts, so the burst plays; the Card's screen takes over only
        // when they stay away.
        if (elapsed === HOLD_AT_MS && !sc.hasCard && (cur.landingReady || cur.card)) {
          heldSince ??= now;
          if (now - heldSince >= ART_WAIT_MS) fallBack();
        } else heldSince = undefined;
        if (elapsed >= BURST_MS && blurredAt === undefined) {
          blurredAt = now;
          const atOnce = elapsed >= BURST_MS + STAGE_BLUR.fadeMs;
          blurStage(atOnce);
          if (atOnce) blurFade = 1;
          sc.setStageBrightness(atOnce ? STAGE_BLUR.glowBrightness : 1);
        }
        if (blurredAt !== undefined && blurFade < 1) {
          blurFade = Math.min(1, (now - blurredAt) / STAGE_BLUR.fadeMs);
          sc.setStageBrightness(1 - (1 - STAGE_BLUR.glowBrightness) * blurFade);
        }
        const nodes = details.current?.children;
        if (nodes?.length) {
          const cue = sc.profile.phase === "details" ? detailAt(elapsed, nodes.length) : null;
          for (let i = 0; i < nodes.length; i++) {
            const node = nodes[i] as HTMLElement;
            const active = cue?.index === i;
            node.hidden = !active;
            if (active) {
              node.style.opacity = String(cue.opacity);
              node.style.transform = `translateY(${((1 - cue.enter) * 22 - cue.exit * 16).toFixed(1)}px) scale(${(0.96 + 0.04 * cue.enter).toFixed(3)})`;
              node.style.filter = `blur(${((1 - cue.enter) * 8 + cue.exit * 5).toFixed(1)}px)`;
              node.style.setProperty("--track", `${((1 - cue.enter) * 0.06).toFixed(3)}em`);
            }
          }
        }
        if (reflection.current && !sc.elapsedAfterTear) {
          const r = reflectionOf(sc.packPose, { width: window.innerWidth, height: window.innerHeight });
          reflection.current.style.transform = `translate3d(0, ${r.dy.toFixed(1)}px, 0) scale(${r.scaleX.toFixed(4)}, -1)`;
        }
        if (cur.stats) {
          cur.stats.frameMs.push(frameMs);
          cur.stats.sceneMs.push(performance.now() - t0);
          cur.stats.samples?.push({
            at: now,
            frameMs,
            updateMs: performance.now() - t0 - sc.profile.renderMs,
            ...sc.profile,
          });
        }
        if (handPending && handedAt === undefined) {
          handedAt = now;
          rootEl.classList.add("handover");
        }
        if (handedAt !== undefined) {
          handOver();
          const k = Math.min(1, (now - handedAt) / BACKDROP_FADE_MS);
          sc.setBackdropFade(1 - k);
          if (!fadeStarted) {
            fadeStarted = true;
            const el = ground.current;
            if (el) {
              el.style.transition = `opacity ${BACKDROP_FADE_MS}ms linear`;
              el.style.opacity = "0";
            }
          }
          if (k >= 1 && !closed) {
            closed = true;
            done();
          }
        }
        if (!cur.manual) frameHandle = requestAnimationFrame((n) => tick(n));
      };
      if (latest.current.manual) {
        (window as unknown as { __rip3d?: unknown }).__rip3d = {
          advance: (ms: number) => {
            virtual += ms;
            tick(virtual);
          },
          rip: () => sc.ripForPlayer(),
          scene: sc,
        };
        last = 0;
      } else {
        if (process.env.NODE_ENV !== "production") {
          (window as unknown as { __rip3d?: unknown }).__rip3d = { scene: sc };
        }
        frameHandle = requestAnimationFrame((n) => tick(n));
      }
    })().catch(() => undefined);

    return () => {
      cancelled = true;
      sceneRef.current = undefined;
      cancelAnimationFrame(frameHandle);
      cleanup();
      scene?.dispose();
      renderer?.dispose();
      renderer?.forceContextLoss();
    };
  }, [mode, price, category, sealImage, sealName, sealPath, backImage, handOver, done, blurStage, skip]);

  const view = { width: vw, height: vh };
  const place = still ? stillPlace(view) : packPlace(view);
  const stage = ripStage({ mode, sceneReady, arrived, hinting, paying });
  shown.current = stage.scene;
  useLayoutEffect(() => {
    sceneRef.current?.setTearable(stage.tearable);
  }, [stage.tearable]);
  useEffect(() => {
    if (stage.scene) sceneRef.current?.wake();
  }, [stage.scene]);

  const arrive = useEffectEvent(() => {
    const el = flat.current;
    if (arrived || !p.from || !el || typeof el.animate !== "function") {
      setArrived(true);
      return;
    }
    const m = arrivalFrom(p.from, place);
    const move = el.animate(
      [{ transform: `translate(${m.dx}px, ${m.dy}px) scale(${m.scale})` }, { transform: "none" }],
      { duration: ARRIVAL_MS, easing: ARRIVAL_EASE },
    );
    const fades = [ground.current, chrome.current].map((layer) =>
      layer?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ARRIVAL_MS * 0.55, easing: "linear" }),
    );
    move.onfinish = () => setArrived(true);
    return () => {
      move.cancel();
      for (const fade of fades) fade?.cancel();
    };
  });
  useLayoutEffect(() => arrive(), []);

  useEffect(() => {
    root.current?.focus({ preventScroll: true });
  }, []);
  const openReady = still && !paying && !opened;
  useEffect(() => {
    if (openReady) openButton.current?.focus({ preventScroll: true });
  }, [openReady]);

  const { line: hint, progress } = ripWords({
    stage: p.stage,
    walletName: p.walletName,
    action: stage.hint ? "tear" : mode === "3d" && stage.flatPack ? "preparing" : "none",
    cardReady,
    tornForMs: skipped ? LATE_CARD_MS : tornForMs,
    moveLost: p.cardHref !== undefined,
  });
  const line = p.problem ?? hint;
  const door = stageArt(view);
  const doorArt = STAGE_ARTS[door.art];
  const floorY = place.top + place.height;
  const progressY = still ? floorY + 22 : floorY + Math.max(28, (vh - floorY) * 0.62);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a full-window region, not a form group
    <div
      ref={root}
      className={closing ? "rip3d closing handover" : "rip3d"}
      role="group"
      aria-label="Opening your pack"
      tabIndex={-1}
      data-mode={mode}
      data-motion={still ? "reduce" : undefined}
    >
      <div ref={ground} className="rip3d-backdrop">
        {(["sharp", "blurred"] as const).map((look) => (
          <div
            key={look}
            className={`rip3d-door-frame ${look}`}
            style={{
              left: door.left,
              top: door.top,
              width: door.width,
              height: door.height,
              transitionDuration: look === "blurred" ? `${STAGE_BLUR.fadeMs}ms` : undefined,
            }}
          >
            {/* biome-ignore lint/performance/noImgElement: a fixed full-bleed layer, sized by the stage */}
            <img className="rip3d-door" src={doorArt[look].door} alt="" draggable={false} />
            <div
              className="rip3d-door-glow"
              style={{
                background: p.accent,
                maskImage: `url(${doorArt[look].glow})`,
                WebkitMaskImage: `url(${doorArt[look].glow})`,
              }}
            />
          </div>
        ))}
        {arrived && !skipped && !opened ? (
          <div
            ref={reflection}
            className={hinting ? "rip3d-reflection" : "rip3d-reflection gone"}
            style={{ left: place.left, top: floorY + 2, width: place.width }}
            aria-hidden="true"
          >
            <PackFace
              sealPath={p.sealPath}
              sealImage={p.sealImage}
              sealName={p.sealName}
              price={p.price}
              category={p.category}
            />
          </div>
        ) : null}
      </div>
      {stage.flatPack && !skipped && (!opened || still) ? (
        <div
          ref={flat}
          className="rip3d-flat-move"
          style={{ left: place.left, top: place.top, width: place.width }}
        >
          <PackFace
            className={cardReady && mode === "fade" && (!still || opened) ? "rip3d-flat out" : "rip3d-flat"}
            sealPath={p.sealPath}
            sealImage={p.sealImage}
            sealName={p.sealName}
            price={p.price}
            category={p.category}
          />
        </div>
      ) : null}
      {mode === "3d" ? (
        <>
          <canvas ref={canvas} />
          <div className="rip3d-details" ref={details}>
            {p.card?.details.map(({ label, value }) => (
              <div key={label} hidden className="rip3d-detail">
                <span className="rip3d-detail-label">{label}</span>
                <strong className="rip3d-detail-value">{value}</strong>
              </div>
            ))}
          </div>
        </>
      ) : null}
      <div ref={chrome} className="rip3d-chrome">
        {line && (
          <div className="rip3d-words" style={{ top: place.top }}>
            <p className={stage.hint && !p.problem ? "rip3d-line rip3d-hint" : "rip3d-line"}>{line}</p>
          </div>
        )}
        {progress && (
          <div className="rip3d-progress" style={{ top: progressY }}>
            <div
              className="rip3d-progress-track"
              role="progressbar"
              aria-label="Pack progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(progress.fill * 100)}
            >
              <span className="rip3d-progress-fill" style={{ transform: `scaleX(${progress.fill})` }} />
            </div>
            {progress.label && <p className="rip3d-progress-label">{progress.label}</p>}
          </div>
        )}
        {p.cardHref ? (
          <a className={buttonClass({ variant: "primary", className: "rip3d-open" })} href={p.cardHref}>
            See your Card
          </a>
        ) : still ? (
          <Button
            ref={openButton}
            variant="primary"
            className="rip3d-open"
            disabled={paying || opened}
            onClick={() => setTornForMs(0)}
          >
            Open
          </Button>
        ) : (
          <Button size="small" className="rip3d-skip" disabled={paying || skipped} onClick={skip}>
            Skip
          </Button>
        )}
      </div>
      <p className="visually-hidden" aria-live="polite">
        {line ?? progress?.label ?? (cardReady ? "Your card is ready" : undefined)}
      </p>
    </div>
  );
}

const SPARKS = [0, 1, 2, 3, 4, 5, 6] as const;

export function RarityEffect({ effect, text }: { effect: "none" | "glow" | "shimmer"; text: string }) {
  if (effect === "none") return null;
  return (
    <>
      <span className="rarity-glow" aria-hidden="true" />
      {effect === "shimmer" ? (
        <>
          <span className="rarity-sheen" aria-hidden="true">
            <span className="rarity-sheen-text">{text}</span>
          </span>
          {SPARKS.map((i) => (
            <i key={i} className="rarity-spark" style={{ "--i": i } as CSSProperties} aria-hidden="true" />
          ))}
        </>
      ) : null}
    </>
  );
}
