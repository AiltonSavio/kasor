"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { packArtFor } from "@/lib/packArt";
import { cardTextureSrc } from "@/lib/rip3d/cardImage";
import type { Rect } from "@/lib/rip3d/handover";
import { grabSide, releaseOutcome, startTear, type Tear, tearAutoStep, tearMove } from "@/lib/rip3d/tear";
import { initial, step, type TimelineState } from "@/lib/rip3d/timeline";

type SceneModule = typeof import("./scene");

/** Starts fetching the 3D code. Call it when a rip is likely (the pack screen shows); the rip itself waits for it. */
export const preloadRip3D = (): Promise<SceneModule> => import("./scene");

export type RipCard = { imageUrl?: string; name: string };

export type FrameStats = { frameMs: number[]; sceneMs: number[] };

export type Rip3DProps = {
  price: number;
  /** The pack's band colour as a hex string. */
  accent: string;
  /** The real Card. It may arrive while the pack is being torn; the pack is held open until it does. */
  card: RipCard | undefined;
  /** The Reveal's slab in pixels, read every frame. */
  getSlabRect: () => Rect | undefined;
  /** The slab is at rest on the Reveal's place: show the Reveal beneath now. */
  onHandOver: () => void;
  /** The overlay has faded: unmount it. */
  onDone: () => void;
  /** Reduced motion asks for the plain cross-fade. */
  reducedMotion?: boolean;
  /** Test hook: pretend WebGL is missing. */
  forceNoWebgl?: boolean;
  stats?: FrameStats;
  /** Dev only: time moves only when `window.__rip3d.advance(ms)` is called, so a recording has exact frames. */
  manual?: boolean;
};

const hex = (accent: string) => {
  const n = Number.parseInt(accent.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255] as const;
};

/** Where the pack rests and how wide it is, from the window alone, so the placeholder and the scene agree. */
export function restPlace(vw: number, vh: number): { x: number; y: number; width: number } {
  const width = Math.min(0.54 * vw, 340, (0.62 * vh) / (1000 / 600));
  return { x: vw / 2, y: vh * (vw > 700 ? 0.42 : 0.46), width };
}

type Mode = "3d" | "fade";

/**
 * The 3D rip as a full-window overlay: the chosen pack lifts, the Player tears the top seal (a drag across it, or a tap),
 * light spills from the mouth, the slab rises out and turns to rest exactly on the Reveal's slab. Without WebGL, after a
 * lost context, or with reduced motion it is a plain cross-fade instead.
 */
export function Rip3D(p: Rip3DProps) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const glow = useRef<HTMLDivElement>(null);
  const glowExtra = useRef<HTMLDivElement>(null);
  const hint = useRef<HTMLParagraphElement>(null);
  const latest = useRef(p);
  latest.current = p;
  const [mode, setMode] = useState<Mode>(p.reducedMotion || p.forceNoWebgl ? "fade" : "3d");
  const [closing, setClosing] = useState(false);
  const [sceneShown, setSceneShown] = useState(false);
  const skip = useRef(false);
  const [vw, setVw] = useState(() => (typeof window === "undefined" ? 390 : window.innerWidth));
  const [vh, setVh] = useState(() => (typeof window === "undefined" ? 844 : window.innerHeight));
  const place = restPlace(vw, vh);
  const art = packArtFor(p.price);
  const [r, g, b] = hex(p.accent);
  const light = `radial-gradient(closest-side at 50% 46%, rgba(${r},${g},${b},0.5), rgba(${r},${g},${b},0.16) 55%, rgba(${r},${g},${b},0) 100%)`;
  const cardReady = Boolean(p.card);

  const finished = useRef(false);
  const finish = useCallback(() => {
    if (finished.current) return;
    finished.current = true;
    latest.current.onHandOver();
    setClosing(true);
    setTimeout(() => latest.current.onDone(), 420);
  }, []);

  // The plain cross-fade: wait for the Card, then hand over and fade.
  useEffect(() => {
    if (mode !== "fade" || !cardReady) return;
    const t = setTimeout(finish, p.reducedMotion ? 120 : 200);
    return () => clearTimeout(t);
  }, [mode, cardReady, finish, p.reducedMotion]);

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
    let scene: InstanceType<SceneModule["RipScene"]> | undefined;
    let cardLoading: string | undefined;
    let cardFailed = false;
    let cleanupListeners = () => {};

    const fallBack = () => {
      if (!cancelled) setMode("fade");
    };

    (async () => {
      let mod: SceneModule;
      let packTexture: Awaited<ReturnType<SceneModule["loadTexture"]>>;
      try {
        mod = await preloadRip3D();
        if (!art) return fallBack();
        packTexture = await mod.loadTexture(art);
        if (cancelled) return;
        scene = new mod.RipScene(el, latest.current.accent, packTexture.texture);
      } catch {
        return fallBack();
      }
      const sc = scene;
      const resize = () => sc.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1);
      resize();
      window.addEventListener("resize", resize);
      const lost = (e: Event) => {
        e.preventDefault();
        fallBack();
      };
      el.addEventListener("webglcontextlost", lost);

      // The Player's gesture.
      let state: TimelineState = initial();
      let clock = 0;
      let tear: Tear = startTear("left");
      let visual = 0;
      let drive: "idle" | "drag" | "auto" | "mend" = "idle";
      const pointer = { x: 0, y: 0 };
      let down: { x: number; fraction: number; moved: boolean } | undefined;
      let queuedTap = false;
      const fractionAt = (x: number) => {
        const pl = restPlace(window.innerWidth, window.innerHeight);
        return (x - (pl.x - pl.width / 2)) / pl.width;
      };
      const onDown = (e: PointerEvent) => {
        if ((e.target as HTMLElement).closest("button")) return;
        el.setPointerCapture?.(e.pointerId);
        down = { x: e.clientX, fraction: fractionAt(e.clientX), moved: false };
      };
      const onMove = (e: PointerEvent) => {
        pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
        pointer.y = (e.clientY / window.innerHeight) * 2 - 1;
        if (!down || (state.phase !== "ready" && state.phase !== "tear")) return;
        const dx = e.clientX - down.x;
        if (Math.abs(dx) > 6) down.moved = true;
        if (drive !== "drag") {
          const side = grabSide(down.fraction, dx);
          if (!side) return;
          tear = startTear(side);
          visual = 0;
          drive = "drag";
        }
        tear = tearMove(tear, fractionAt(e.clientX));
      };
      const onUp = () => {
        if (!down) return;
        const d = down;
        down = undefined;
        if (state.phase === "lift") {
          queuedTap = true;
          return;
        }
        if (state.phase !== "ready" && state.phase !== "tear") return;
        if (drive !== "drag") {
          tear = startTear("left");
          drive = "auto";
          return;
        }
        drive = releaseOutcome(tear.progress, d.moved) === "auto" ? "auto" : "mend";
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") skip.current = true;
        if ((e.key === "Enter" || e.key === " ") && (e.target as HTMLElement) === rootEl) {
          e.preventDefault();
          if (state.phase === "ready" && drive === "idle") {
            tear = startTear("left");
            drive = "auto";
          }
        }
      };
      rootEl.addEventListener("pointerdown", onDown);
      rootEl.addEventListener("pointermove", onMove);
      rootEl.addEventListener("pointerup", onUp);
      rootEl.addEventListener("pointercancel", onUp);
      window.addEventListener("keydown", onKey);
      cleanupListeners = () => {
        window.removeEventListener("resize", resize);
        el.removeEventListener("webglcontextlost", lost);
        rootEl.removeEventListener("pointerdown", onDown);
        rootEl.removeEventListener("pointermove", onMove);
        rootEl.removeEventListener("pointerup", onUp);
        rootEl.removeEventListener("pointercancel", onUp);
        window.removeEventListener("keydown", onKey);
      };

      let last = latest.current.manual ? 0 : performance.now();
      let handedOver = false;
      const tick = (now: number) => {
        if (cancelled) return;
        const dt = Math.min(now - last, 50);
        const frameMs = now - last;
        last = now;
        clock += dt;
        const cur = latest.current;

        // Texture for the real Card, as soon as it is there. A face that cannot be read means the plain fade.
        if (cur.card?.imageUrl && cardLoading !== cur.card.imageUrl && !cardFailed) {
          cardLoading = cur.card.imageUrl;
          const url = cardLoading;
          mod
            .loadTexture(cardTextureSrc(url))
            .then((t) => {
              if (!cancelled && cardLoading === url) sc.setCardTexture(t.texture, t.width, t.height);
            })
            .catch(() => {
              cardFailed = true;
              fallBack();
            });
        }

        if (queuedTap && state.phase === "ready") {
          queuedTap = false;
          tear = startTear("left");
          drive = "auto";
        }
        if (drive === "auto") tear = tearAutoStep(tear, dt, "finish");
        if (drive === "mend") {
          tear = tearAutoStep(tear, dt, "mend");
          if (tear.progress === 0) drive = "idle";
        }
        const follow = drive === "drag" ? 1 - Math.exp(-dt / 55) : 1;
        visual = drive === "idle" ? 0 : visual + (tear.progress - visual) * follow;
        if (Math.abs(tear.progress - visual) < 0.002) visual = tear.progress;

        state = step(state, dt, {
          cardReady: sc.hasSlab,
          tear: state.phase === "lift" ? undefined : visual,
          skip: skip.current,
        });
        const pl = restPlace(window.innerWidth, window.innerHeight);
        const t0 = performance.now();
        const { pose } = sc.frame({
          state,
          clock,
          tear: { side: tear.side, progress: visual },
          pointer,
          slabRect: cur.getSlabRect(),
          packCentre: { x: pl.x, y: pl.y },
          packWidth: pl.width,
        });
        setSceneShown(true);
        if (cur.stats) {
          cur.stats.frameMs.push(frameMs);
          cur.stats.sceneMs.push(performance.now() - t0);
        }
        if (glow.current) {
          glow.current.style.transform = `scale(${(1 + (pose.glow - 0.55) * 0.55).toFixed(3)})`;
          if (glowExtra.current)
            glowExtra.current.style.opacity = String(Math.min(1, Math.max(0, (pose.glow - 0.55) / 0.8)));
        }
        if (hint.current)
          hint.current.style.opacity = state.phase === "ready" && drive === "idle" ? "1" : "0";
        if (state.phase === "done" && !handedOver) {
          handedOver = true;
          finish();
        }
        if (!cur.manual) frameHandle = requestAnimationFrame(tick);
      };
      if (latest.current.manual) {
        // Test and recording hook: the caller moves time forward itself, one fixed step at a time.
        let virtual = 0;
        (window as unknown as { __rip3d?: unknown }).__rip3d = {
          advance: (ms: number) => {
            virtual += ms;
            tick(virtual);
          },
        };
      } else {
        frameHandle = requestAnimationFrame(tick);
      }
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(frameHandle);
      cleanupListeners();
      scene?.dispose();
    };
  }, [mode, art, finish]);

  const glowStyle = (extra: boolean) => ({
    background: light,
    left: place.x - place.width * 1.9,
    top: place.y - place.width * 1.9,
    width: place.width * 3.8,
    height: place.width * 3.8,
    opacity: extra ? 0 : 1,
  });

  return (
    // biome-ignore lint/a11y/useSemanticElements: a full-window region, not a form group
    <div
      ref={root}
      className={closing ? "rip3d closing" : "rip3d"}
      role="group"
      aria-label="Opening your pack"
      tabIndex={-1}
      data-mode={mode}
    >
      <div className="rip3d-backdrop" />
      <div ref={glow} className="rip3d-glow" style={glowStyle(false)} aria-hidden="true" />
      <div ref={glowExtra} className="rip3d-glow" style={glowStyle(true)} aria-hidden="true" />
      {mode === "fade" && art ? (
        // biome-ignore lint/performance/noImgElement: static pack art, placed like the carousel's
        <img
          className={cardReady ? "rip3d-flat out" : "rip3d-flat"}
          src={art}
          alt=""
          draggable={false}
          style={{
            left: place.x - place.width / 2,
            top: place.y - place.width * (1000 / 600) * 0.5,
            width: place.width,
          }}
        />
      ) : null}
      {mode === "3d" ? <canvas ref={canvas} /> : null}
      {mode === "3d" && art && !sceneShown ? (
        // biome-ignore lint/performance/noImgElement: stands in until the scene has started
        <img
          className="rip3d-flat first-frame"
          src={art}
          alt=""
          draggable={false}
          style={{
            left: place.x - place.width / 2,
            top: place.y - place.width * (1000 / 600) * 0.5,
            width: place.width,
          }}
        />
      ) : null}
      <p ref={hint} className="rip3d-hint" style={{ opacity: 0 }}>
        Drag across the top to tear it open, or tap
      </p>
      <button
        type="button"
        className="rip3d-skip"
        onClick={() => {
          skip.current = true;
          if (mode === "fade" && cardReady) finish();
        }}
      >
        Skip
      </button>
      <p className="visually-hidden" aria-live="polite">
        {cardReady ? "Your card is ready" : "Opening your pack"}
      </p>
    </div>
  );
}
