"use client";

import { type CSSProperties, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { packArtFor } from "@/lib/packArt";
import { packFaceUrl } from "@/lib/packFace";
import type { TierKey } from "@/lib/packs";
import { TIERS, tierStyle } from "@/lib/rarity";
import { cardTextureSrc } from "@/lib/rip3d/cardImage";
import type { Rect } from "@/lib/rip3d/handover";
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
import { BURST_MS, detailAt } from "@/lib/rip3d/timeline";
import { LATE_CARD_MS, type PurchaseStage, ripWords, tearableStage } from "@/lib/rip3d/words";
import { ripMark, ripSceneStep } from "@/lib/ripTiming";
import { Button } from "../Button";
import { PackFace } from "../PackArt";

type Entry = typeof import("./entry");

/** Starts fetching the 3D code. Call it when a rip is likely (the pack screen shows); the rip itself waits for it. */
export const preloadRip3D = (): Promise<Entry> => {
  if (typeof window !== "undefined")
    preloadStageArt(stageArt({ width: window.innerWidth, height: window.innerHeight }).art);
  return import("./entry");
};

const stageArtAsked = new Set<StageArtKey>();
/**
 * Loads and decodes a stage art's images, sharp and blurred, once: the art for the window's shape with the 3D code, so the rip
 * opens on its stage at once, and the other while the rip is open, so a resize or a turn across the switch finds it ready.
 */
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
  /** The Pack stays sealed until payment confirmation. No stage means a preview without a purchase. */
  stage?: PurchaseStage;
  /** The paying wallet's name: a real wallet asks the Player to approve, a built-in one pays by itself. */
  walletName?: string;
  /** The pack the Player pressed, in pixels: the rip's pack travels from there to its place. */
  from?: Rect;
  /** The live line already displayed by the Reveal. */
  getTickerText?: () => string;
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
type Scene = InstanceType<Entry["RipScene"]>;
const BACKDROP_FADE_MS = 300;
const CANVAS_FADE_MS = 160;
const ARRIVAL_MS = 520;
const ARRIVAL_EASE = "cubic-bezier(0.23, 1, 0.32, 1)";

/**
 * The pack arrives from the carousel and waits, alive, under one line of words; once it is paid for, a dotted line across its
 * seal shows where to tear. It bursts into printed foil; the tape circles the rising slab and settles above its revealed face.
 * A reduced-motion request gets a still pack and an Open button; a WebGL failure or an unreadable card image the plain fade.
 */
export function Rip3D(p: Rip3DProps) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const white = useRef<HTMLDivElement>(null);
  const details = useRef<HTMLDivElement>(null);
  const ground = useRef<HTMLDivElement>(null);
  const flat = useRef<HTMLDivElement>(null);
  const reflection = useRef<HTMLDivElement>(null);
  const chrome = useRef<HTMLDivElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const sceneRef = useRef<Scene>(undefined);
  const latest = useRef(p);
  latest.current = p;
  // Reduced motion: the still pack and its Open button, decided once for the whole rip.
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
  /** The 3D pack is on screen: the scene draws only from then on (until then the flat pack stands in). */
  const shown = useRef(false);
  const skip = useRef<() => void>(() => {});
  const art = packArtFor(p.price, p.category);
  const cardReady = Boolean(p.card);
  const paying = !tearableStage(p.stage);
  // Without WebGL the Pack opens automatically once paid. Its Card can be late too.
  const waitingForCard = opened || (mode === "fade" && !still && !paying);
  useEffect(() => {
    if (!waitingForCard || cardReady) return;
    const timer = setTimeout(() => setTornForMs(LATE_CARD_MS), LATE_CARD_MS);
    return () => clearTimeout(timer);
  }, [waitingForCard, cardReady]);
  const finished = useRef(false);
  const [vw, setVw] = useState(() => (typeof window === "undefined" ? 390 : window.innerWidth));
  const [vh, setVh] = useState(() => (typeof window === "undefined" ? 844 : window.innerHeight));

  const done = useCallback(() => {
    setClosing(true);
    setTimeout(() => latest.current.onDone(), CANVAS_FADE_MS + 40);
  }, []);
  /**
   * The Card is out: the stage blurs and darkens behind it (ticket 64), fading unless `atOnce` (the Card is handed over right
   * away, so a fade would never be seen). On the backdrop, which React never restyles.
   */
  const blurStage = useCallback((atOnce: boolean) => {
    ground.current?.classList.add("blurred");
    if (atOnce) ground.current?.classList.add("at-once");
  }, []);
  const handOver = useCallback(() => {
    if (finished.current) return;
    finished.current = true;
    root.current?.classList.add("handover");
    latest.current.onHandOver();
  }, []);

  // The plain cross-fade: wait for the Card (and on the still pack for Open), then hand over and fade.
  useEffect(() => {
    if (mode !== "fade" || !cardReady || (still && !opened)) return;
    blurStage(true);
    const t = setTimeout(
      () => {
        handOver();
        done();
      },
      still ? 120 : 200,
    );
    return () => clearTimeout(t);
  }, [mode, cardReady, handOver, done, blurStage, still, opened]);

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
        // The layout effect opens the gate when the scene and its prompt are on screen together.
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
      let blurredAt: number | undefined;
      let blurFade = 0;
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
        const t0 = performance.now();
        // The canvas stays visible from the start, as hiding and showing a WebGL canvas costs a long frame on a phone.
        if (shown.current) sc.update(now);
        const elapsed = sc.elapsedAfterTear;
        // From the burst the stage blurs and darkens: the baked blurred stage fades in by CSS, and the scene's own glow darkens
        // with it. A Skip lands past the burst and is handed over at once: the blurred stage shows without its fade.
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
        // The reflection on the floor follows the waiting pack: a transform only, on its own layer.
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
  }, [mode, art, handOver, done, blurStage]);

  const view = { width: vw, height: vh };
  const place = still ? stillPlace(view) : packPlace(view);
  // Until the 3D scene is up and the pack has arrived, the flat pack stands in its place; the tear waits for the payment.
  const stage = ripStage({ mode, sceneReady, arrived, hinting, paying });
  shown.current = stage.scene;
  useLayoutEffect(() => {
    sceneRef.current?.setTearable(stage.tearable);
  }, [stage.tearable]);
  useEffect(() => {
    if (stage.scene) sceneRef.current?.wake();
  }, [stage.scene]);

  // The move from the carousel: the flat pack starts over the pack the Player pressed and travels to its place while the
  // backdrop comes up over the page. Transforms and opacity only, so a busy main thread (the scene being built) cannot stall it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the move plays once, from where the pack was pressed
  useLayoutEffect(() => {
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
    // The stage, its words and its buttons come up together over the page.
    const fades = [ground.current, chrome.current].map((layer) =>
      layer?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ARRIVAL_MS * 0.55, easing: "linear" }),
    );
    move.onfinish = () => setArrived(true);
    return () => {
      move.cancel();
      for (const fade of fades) fade?.cancel();
    };
  }, []);

  // The rip takes the focus, so Enter and Space reach it, not the page behind (which is inert while it is up); on the still
  // pack, Open takes it as soon as it can be pressed.
  useEffect(() => {
    root.current?.focus({ preventScroll: true });
  }, []);
  const openReady = still && !paying && !opened;
  useEffect(() => {
    if (openReady) openButton.current?.focus({ preventScroll: true });
  }, [openReady]);

  const { line, progress } = ripWords({
    stage: p.stage,
    walletName: p.walletName,
    action: stage.hint ? "tear" : mode === "3d" && stage.flatPack ? "preparing" : "none",
    cardReady,
    tornForMs,
  });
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
      {/* The stage (round 31, S1; wide windows: ticket 64): the open vault door, its inside glowing in the pack's colour. Its
          blurred copy fades in over it once the Card is out. */}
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
        {/* The pack's reflection on the floor, once the pack has arrived; it fades with the stage. */}
        {arrived ? (
          <div
            ref={reflection}
            className={hinting ? "rip3d-reflection" : "rip3d-reflection gone"}
            style={{ left: place.left, top: floorY + 2, width: place.width }}
            aria-hidden="true"
          >
            <PackFace src={art} price={p.price} category={p.category} />
          </div>
        ) : null}
      </div>
      {stage.flatPack ? (
        <div
          ref={flat}
          className="rip3d-flat-move"
          style={{ left: place.left, top: place.top, width: place.width }}
        >
          <PackFace
            className={cardReady && mode === "fade" && (!still || opened) ? "rip3d-flat out" : "rip3d-flat"}
            src={art}
            price={p.price}
            category={p.category}
          />
        </div>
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
      {/* The words and buttons come up with the stage and leave with it. */}
      <div ref={chrome} className="rip3d-chrome">
        {line && (
          <div className="rip3d-words" style={{ top: place.top }}>
            <p className={stage.hint ? "rip3d-line rip3d-hint" : "rip3d-line"}>{line}</p>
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
        {still ? (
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
          <Button
            size="small"
            className="rip3d-skip"
            disabled={paying}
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
        )}
      </div>
      <p className="visually-hidden" aria-live="polite">
        {line ?? progress?.label ?? (cardReady ? "Your card is ready" : undefined)}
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
