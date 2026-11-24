"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { packArtFor } from "@/lib/packArt";
import { cardTextureSrc } from "@/lib/rip3d/cardImage";
import type { Rect } from "@/lib/rip3d/handover";
import { finishesOnRelease, gestureOf } from "@/lib/rip3d/swipe";
import { Floor } from "../Floor";

type Entry = typeof import("./entry");

/** Starts fetching the 3D code. Call it when a rip is likely (the pack screen shows); the rip itself waits for it. */
export const preloadRip3D = (): Promise<Entry> => import("./entry");

export type RipCard = { imageUrl?: string; name: string };
export type FrameStats = { frameMs: number[]; sceneMs: number[] };

export type Rip3DProps = {
  price: number;
  /** The pack's band colour as a hex string. */
  accent: string;
  /** The real Card. It may arrive while the pack is being torn; the tunnel waits for it. */
  card: RipCard | undefined;
  /** The Reveal's slab in pixels, read every frame. */
  getSlabRect: () => Rect | undefined;
  /** The Reveal's ribbon (its svg box) in pixels, read every frame: the ribbon lies down exactly there. */
  getRibbonRect: () => Rect | undefined;
  /** The Reveal's grid floor in pixels, read every frame: the stage shows the same floor from the start. */
  getFloorRect: () => Rect | undefined;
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

type Mode = "3d" | "fade";
const BACKDROP_FADE_MS = 300;
const CANVAS_FADE_MS = 160;

/**
 * The 3D rip as a full-window overlay: the Player swipes across the pack's top seal, light and a burst in the band's
 * colour carry the pack away, a thick glass slab holding the real Card rises, turns, and settles exactly on the Reveal's
 * slab. Without WebGL, after a lost context, or with reduced motion it is a plain cross-fade instead.
 */
export function Rip3D(p: Rip3DProps) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const ground = useRef<HTMLDivElement>(null);
  const floor = useRef<HTMLDivElement>(null);
  const latest = useRef(p);
  latest.current = p;
  const [mode, setMode] = useState<Mode>(p.reducedMotion || p.forceNoWebgl ? "fade" : "3d");
  const [closing, setClosing] = useState(false);
  const [hinting, setHinting] = useState(true);
  const skip = useRef<() => void>(() => {});
  const art = packArtFor(p.price);
  const cardReady = Boolean(p.card);
  const finished = useRef(false);
  const [vw, setVw] = useState(() => (typeof window === "undefined" ? 390 : window.innerWidth));
  const [vh, setVh] = useState(() => (typeof window === "undefined" ? 844 : window.innerHeight));

  const done = useCallback(() => {
    setClosing(true);
    setTimeout(() => latest.current.onDone(), CANVAS_FADE_MS + 40);
  }, []);
  const handOver = useCallback(() => {
    if (finished.current) return;
    finished.current = true;
    latest.current.onHandOver();
  }, []);

  // The plain cross-fade: wait for the Card, then hand over and fade.
  useEffect(() => {
    if (mode !== "fade" || !cardReady) return;
    const t = setTimeout(
      () => {
        handOver();
        done();
      },
      p.reducedMotion ? 120 : 200,
    );
    return () => clearTimeout(t);
  }, [mode, cardReady, handOver, done, p.reducedMotion]);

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
    let scene: InstanceType<Entry["RipScene"]> | undefined;
    let renderer: ReturnType<Entry["createRenderer"]> | undefined;
    let cleanup = () => {};
    let handPending = false;
    const fallBack = () => {
      if (!cancelled) setMode("fade");
    };

    (async () => {
      let mod: Entry;
      try {
        mod = await preloadRip3D();
        if (cancelled) return;
        const url = (name: string) => `/${name}`;
        const pack = await mod.loadTexture(art ?? url("packs/pack-50.webp"));
        if (cancelled) return;
        renderer = mod.createRenderer(el);
        const size = () => ({ width: window.innerWidth, height: window.innerHeight });
        scene = new mod.RipScene({
          renderer,
          ...size(),
          textures: { packFront: pack.texture, packBack: pack.texture },
          accent: latest.current.accent,
          getSlabRect: () => latest.current.getSlabRect(),
          getRibbonRect: () => latest.current.getRibbonRect(),
          onPhase: (phase) => {
            if (phase === "done") handPending = true;
            rootEl.dataset.phase = phase;
            if (phase !== "idle") setHinting(false);
          },
        });
      } catch (error) {
        console.error("rip3d: the scene could not start", error);
        return fallBack();
      }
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
      window.addEventListener("resize", fitView);
      const lost = (e: Event) => {
        e.preventDefault();
        fallBack();
      };
      el.addEventListener("webglcontextlost", lost);

      // The Player's gesture: a sideways swipe anywhere on the pack tears the top seal as the finger goes (the scene's own
      // trace wants a finger on the seal's thin line, which a thumb on a phone rarely hits); a tap tears it by itself.
      type Down = { x: number; y: number; swiping: boolean };
      let down: Down | undefined;
      const frac = (x: number, y: number) => [x / window.innerWidth, y / window.innerHeight] as const;
      const onDown = (e: PointerEvent) => {
        if ((e.target as HTMLElement).closest("button")) return;
        rootEl.setPointerCapture?.(e.pointerId);
        down = { x: e.clientX, y: e.clientY, swiping: false };
        lastX = e.clientX;
        lastY = e.clientY;
      };
      const onMove = (e: PointerEvent) => {
        if (!down) return sc.pointerMove(...frac(e.clientX, e.clientY));
        const line = sc.tearLineOnScreen();
        if (!down.swiping && gestureOf(down, { x: e.clientX, y: e.clientY }) === "swipe") {
          down.swiping = true;
          sc.pointerDown(down.x / window.innerWidth, line.y);
        }
        if (down.swiping) sc.pointerMove(e.clientX / window.innerWidth, line.y);
        else sc.pointerMove(...frac(e.clientX, e.clientY));
        lastX = e.clientX;
        lastY = e.clientY;
      };
      let lastX = 0;
      let lastY = 0;
      const onUp = () => {
        const d = down;
        down = undefined;
        if (!d) return;
        if (d.swiping) {
          const line = sc.tearLineOnScreen();
          const crossed = Math.abs(lastX - d.x) / (window.innerWidth * (line.right - line.left));
          sc.pointerUp();
          if (finishesOnRelease(crossed)) sc.ripForPlayer();
          return;
        }
        sc.pointerUp();
        if (gestureOf(d, { x: lastX, y: lastY }) === "tap") sc.ripForPlayer();
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") sc.skip();
        if ((e.key === "Enter" || e.key === " ") && (e.target as HTMLElement) === rootEl) {
          e.preventDefault();
          sc.ripForPlayer();
        }
      };
      rootEl.addEventListener("pointerdown", onDown);
      rootEl.addEventListener("pointermove", onMove);
      rootEl.addEventListener("pointerup", onUp);
      rootEl.addEventListener("pointercancel", onUp);
      window.addEventListener("keydown", onKey);
      skip.current = () => sc.skip();
      cleanup = () => {
        window.removeEventListener("resize", fitView);
        el.removeEventListener("webglcontextlost", lost);
        rootEl.removeEventListener("pointerdown", onDown);
        rootEl.removeEventListener("pointermove", onMove);
        rootEl.removeEventListener("pointerup", onUp);
        rootEl.removeEventListener("pointercancel", onUp);
        window.removeEventListener("keydown", onKey);
      };

      let cardLoading: string | undefined;
      let cardFailed = false;
      let last = performance.now();
      let closed = false;
      const tick = (now: number) => {
        if (cancelled) return;
        const cur = latest.current;
        const frameMs = now - last;
        last = now;
        // The real Card's image becomes the slab's face as soon as it is there. A face that cannot be read: plain fade.
        if (cur.card?.imageUrl && cardLoading !== cur.card.imageUrl && !cardFailed) {
          cardLoading = cur.card.imageUrl;
          const imageUrl = cardLoading;
          mod
            .loadTexture(cardTextureSrc(imageUrl))
            .then((t) => {
              if (!cancelled && cardLoading === imageUrl) sc.setCard(t.texture, t.width, t.height);
            })
            .catch(() => {
              cardFailed = true;
              fallBack();
            });
        }
        const fr = cur.getFloorRect();
        if (fr && floor.current) {
          const st = floor.current.style;
          st.left = `${fr.left}px`;
          st.top = `${fr.top}px`;
          st.width = `${fr.width}px`;
          st.height = `${fr.height}px`;
          st.display = "block";
        }
        const t0 = performance.now();
        sc.update(now);
        if (cur.stats) {
          cur.stats.frameMs.push(frameMs);
          cur.stats.sceneMs.push(performance.now() - t0);
        }
        // The hand-over: the Reveal shows, the backdrop melts away, then the canvas goes; the slab never moves.
        if (handPending && handedAt === undefined) handedAt = now;
        if (handedAt !== undefined) {
          handOver();
          const k = Math.min(1, (now - handedAt) / BACKDROP_FADE_MS);
          sc.setBackdropFade(1 - k);
          if (ground.current) ground.current.style.opacity = String(1 - k);
          if (floor.current) floor.current.style.opacity = String(1 - k);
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
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(frameHandle);
      cleanup();
      scene?.dispose();
      renderer?.dispose();
      renderer?.forceContextLoss();
    };
  }, [mode, art, handOver, done]);

  const place = { x: vw / 2, y: vh * 0.45, width: Math.min(0.54 * vw, 340, (0.62 * vh) / (1000 / 600)) };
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
      <div ref={ground} className="rip3d-backdrop" />
      {mode === "3d" ? (
        <div ref={floor} className="rip3d-floor" style={{ display: "none" }}>
          <Floor />
        </div>
      ) : null}
      {mode === "fade" && art ? (
        // biome-ignore lint/performance/noImgElement: static pack art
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
      {mode === "3d" ? (
        <p className="rip3d-hint" style={{ opacity: hinting ? 1 : 0 }}>
          Swipe across the top to tear it open, or tap
        </p>
      ) : null}
      <button
        type="button"
        className="rip3d-skip"
        onClick={() => {
          skip.current();
          if (mode === "fade" && cardReady) {
            handOver();
            done();
          }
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
