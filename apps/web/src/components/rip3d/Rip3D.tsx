"use client";

import { type CSSProperties, useCallback, useEffect, useRef, useState } from "react";
import { packArtFor } from "@/lib/packArt";
import { packFaceUrl } from "@/lib/packFace";
import type { TierKey } from "@/lib/packs";
import { TIERS, tierStyle } from "@/lib/rarity";
import { cardTextureSrc } from "@/lib/rip3d/cardImage";
import type { Rect } from "@/lib/rip3d/handover";
import { ripStage } from "@/lib/rip3d/stage";
import { gestureOf } from "@/lib/rip3d/swipe";
import { detailAt } from "@/lib/rip3d/timeline";
import { ripMark, ripSceneStep } from "@/lib/ripTiming";
import { Button } from "../Button";
import { Floor } from "../Floor";
import { PackFace } from "../PackArt";

type Entry = typeof import("./entry");

/** Starts fetching the 3D code. Call it when a rip is likely (the pack screen shows); the rip itself waits for it. */
export const preloadRip3D = (): Promise<Entry> => import("./entry");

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
  price: number;
  /** The franchise name set on the pack ("Pokémon"); the art itself carries no lettering. */
  category?: string;
  /** The pack's band colour as a hex string. */
  accent: string;
  /** The real Card. It may arrive while the pack is being torn; the burst waits for it. */
  card: RipCard | undefined;
  /** The Card's image, known before the Card is handed over: its texture is read meanwhile, so the burst does not wait for it. */
  expectImage?: string;
  /** The Reveal's slab in pixels, read every frame. */
  getSlabRect: () => Rect | undefined;
  /** One plain line of what is happening while the pack is held (for example the wallet approval). */
  status?: string;
  /** The live line already displayed by the Reveal. */
  getTickerText?: () => string;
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
 * The pack bursts into printed foil. The tape circles the rising slab and settles above its revealed face.
 * A reduced-motion request, a WebGL failure or an unreadable card image uses the plain cross-fade.
 */
export function Rip3D(p: Rip3DProps) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const white = useRef<HTMLDivElement>(null);
  const details = useRef<HTMLDivElement>(null);
  const ground = useRef<HTMLDivElement>(null);
  const floor = useRef<HTMLDivElement>(null);
  const latest = useRef(p);
  latest.current = p;
  const [mode, setMode] = useState<Mode>(() =>
    p.reducedMotion ||
    p.forceNoWebgl ||
    (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      ? "fade"
      : "3d",
  );
  const [closing, setClosing] = useState(false);
  const [hinting, setHinting] = useState(true);
  const [sceneReady, setSceneReady] = useState(false);
  const skip = useRef<() => void>(() => {});
  const art = packArtFor(p.price, p.category);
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
    root.current?.classList.add("handover");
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
        const face = await packFaceUrl(art, latest.current.price, latest.current.category);
        if (cancelled) return;
        step("pack face");
        const pack = await mod.loadTexture(face);
        if (cancelled) return;
        step("pack texture");
        // The context, the scene and its warm-up are each a piece of main-thread work; a frame passes between them, so the
        // opening screen never stands still for all three at once.
        const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        renderer = mod.createRenderer(el);
        step("WebGL context");
        await frame();
        if (cancelled) return;
        const size = () => ({ width: window.innerWidth, height: window.innerHeight });
        scene = new mod.RipScene({
          deferWarm: true,
          renderer,
          ...size(),
          textures: { packFront: pack.texture, packBack: pack.texture },
          accent: latest.current.accent,
          getSlabRect: () => latest.current.getSlabRect(),
          getTickerText: () => latest.current.getTickerText?.() ?? "",
          font: getComputedStyle(document.body).fontFamily,
          onPhase: (phase) => {
            if (phase === "torn" || phase === "burst" || phase === "done") ripMark(phase);
            if (phase === "done") handPending = true;
            rootEl.dataset.phase = phase;
            if (phase !== "idle") setHinting(false);
          },
        });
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
      setSceneReady(true);
      window.addEventListener("resize", fitView);
      const lost = (e: Event) => {
        e.preventDefault();
        fallBack();
      };
      el.addEventListener("webglcontextlost", lost);

      // The Player's gesture: a sideways swipe anywhere on the pack unzips the seal under the finger (the thin seal line is
      // too small a target for a thumb); a tap tears it by itself. A finger on the pack dents the foil.
      type Down = { x: number; y: number; swiping: boolean };
      let down: Down | undefined;
      let lastX = 0;
      let lastY = 0;
      const frac = (x: number, y: number) => [x / window.innerWidth, y / window.innerHeight] as const;
      const onDown = (e: PointerEvent) => {
        if ((e.target as HTMLElement).closest("button")) return;
        rootEl.setPointerCapture?.(e.pointerId);
        down = { x: e.clientX, y: e.clientY, swiping: false };
        lastX = e.clientX;
        lastY = e.clientY;
        sc.press(...frac(e.clientX, e.clientY));
      };
      const onMove = (e: PointerEvent) => {
        lastX = e.clientX;
        lastY = e.clientY;
        if (!down) return;
        if (!down.swiping && gestureOf(down, { x: e.clientX, y: e.clientY }) === "swipe") {
          down.swiping = true;
          sc.swipeBegin(e.clientX - down.x);
        }
        sc.press(...frac(e.clientX, e.clientY));
        if (down.swiping) sc.swipeMove(e.clientX / window.innerWidth);
      };
      const onUp = () => {
        const d = down;
        down = undefined;
        sc.liftFinger();
        if (!d) return;
        if (d.swiping) return sc.swipeEnd();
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

      let fadeStarted = false;
      let whiteOn = true;
      let cardLoading: { url: string; texture: ReturnType<Entry["loadTexture"]> } | undefined;
      let cardSet: string | undefined;
      let cardFailed = false;
      let last = performance.now();
      let closed = false;
      const tick = (now: number) => {
        if (cancelled) return;
        const cur = latest.current;
        const frameMs = now - last;
        last = now;
        // The real Card's image becomes the slab's face as soon as it is there. A face that cannot be read: plain fade.
        // Its texture is read as soon as the image is known, which is before the Card itself is handed over.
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
        const elapsed = sc.elapsedAfterTear;
        if (white.current) {
          // The slab's own glow: centred on the card, spreading from its edge until it fills the frame, then falling back on it.
          const x = sc.exposure;
          // Only when it is on screen: a full-window blended layer costs a phone's compositor every frame it exists.
          const on = x.white > 0;
          if (on || whiteOn) {
            white.current.style.opacity = String(x.white);
            white.current.style.background = on
              ? `radial-gradient(circle at ${x.x.toFixed(1)}px ${x.y.toFixed(1)}px, rgb(${x.tint}) ${x.inner.toFixed(1)}px, rgba(${x.tint},0) ${Math.max(x.outer, x.inner + 1).toFixed(1)}px)`
              : "";
            if (on !== whiteOn) white.current.style.display = on ? "block" : "none";
            whiteOn = on;
          }
        }
        const nodes = details.current?.children;
        if (nodes?.length) {
          const cue = detailAt(elapsed, nodes.length);
          for (let i = 0; i < nodes.length; i++) {
            const node = nodes[i] as HTMLElement;
            const active = cue?.index === i;
            node.hidden = !active;
            if (active) {
              // The words arrive rising out of a blur with their tracking settling, and leave upward.
              node.style.opacity = String(cue.opacity);
              node.style.transform = `translateY(${((1 - cue.enter) * 22 - cue.exit * 16).toFixed(1)}px) scale(${(0.96 + 0.04 * cue.enter).toFixed(3)})`;
              node.style.filter = `blur(${((1 - cue.enter) * 8 + cue.exit * 5).toFixed(1)}px)`;
              node.style.setProperty("--track", `${((1 - cue.enter) * 0.06).toFixed(3)}em`);
            }
          }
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
        // The hand-over: the Reveal shows, the backdrop melts away, then the canvas goes; the slab never moves.
        if (handPending && handedAt === undefined) {
          handedAt = now;
          // From here the overlay and everything in it take no touches: the Card's screen under it is the Player's.
          rootEl.classList.add("handover");
        }
        if (handedAt !== undefined) {
          handOver();
          const k = Math.min(1, (now - handedAt) / BACKDROP_FADE_MS);
          sc.setBackdropFade(1 - k);
          // One CSS transition each, started once: no style writes on the page for the rest of the fade.
          if (!fadeStarted) {
            fadeStarted = true;
            for (const el of [ground.current, floor.current]) {
              if (!el) continue;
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
      cancelAnimationFrame(frameHandle);
      cleanup();
      scene?.dispose();
      renderer?.dispose();
      renderer?.forceContextLoss();
    };
  }, [mode, art, handOver, done]);

  const place = { x: vw / 2, y: vh * 0.45, width: Math.min(0.54 * vw, 340, (0.62 * vh) / (1000 / 600)) };
  // Until the 3D scene is up the flat pack stands in its place, and the tear prompt waits for the pack it talks about.
  const stage = ripStage({ mode, sceneReady, hinting });
  return (
    // biome-ignore lint/a11y/useSemanticElements: a full-window region, not a form group
    <div
      ref={root}
      className={closing ? "rip3d closing handover" : "rip3d"}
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
      {stage.flatPack ? (
        <PackFace
          className={cardReady && mode === "fade" ? "rip3d-flat out" : "rip3d-flat"}
          src={art}
          price={p.price}
          category={p.category}
          style={{
            left: place.x - place.width / 2,
            top: place.y - place.width * (1000 / 600) * 0.5,
            width: place.width,
          }}
        />
      ) : null}
      {mode === "3d" ? (
        <>
          <canvas ref={canvas} />
          <div className="rip3d-details" ref={details}>
            {p.card?.details.map(({ label, value, tier }) => (
              <div
                key={label}
                hidden
                className={tier ? `rip3d-detail fx-${TIERS[tier].effect}` : "rip3d-detail"}
                style={tier ? tierStyle(tier) : undefined}
              >
                <span className="rip3d-detail-label">{label}</span>
                <strong className="rip3d-detail-value">
                  {value}
                  {tier ? <RarityEffect effect={TIERS[tier].effect} text={value} /> : null}
                </strong>
              </div>
            ))}
          </div>
          <div ref={white} className="rip3d-white" aria-hidden="true" />
        </>
      ) : null}
      {mode === "3d" ? (
        <p className="rip3d-hint" style={{ opacity: stage.hint ? 1 : 0 }}>
          Swipe across the top to tear it open, or tap
        </p>
      ) : null}
      <Button
        size="small"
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
      </Button>
      {p.status && !cardReady ? <p className="rip3d-status">{p.status}</p> : null}
      <p className="visually-hidden" aria-live="polite">
        {cardReady ? "Your card is ready" : "Opening your pack"}
      </p>
    </div>
  );
}

const SPARKS = [0, 1, 2, 3, 4, 5, 6] as const;

/**
 * The rarity's effect before the Reveal, larger for a higher tier: a soft breathing glow behind the word (Rare), and for Epic
 * also a band of light sweeping across the letters and sparks rising from them. Transforms and opacity only; reduced motion
 * keeps a still glow.
 */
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
