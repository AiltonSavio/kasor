"use client";

import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  beamLevel,
  classifyPointer,
  dragPosition,
  isSettled,
  lightAt,
  type SpringState,
  settleTarget,
  slotCss,
  springStep,
  stageGlow,
  tapAction,
} from "@/lib/carousel";
import { dotWindow } from "@/lib/dots";
import { floatMotionIn } from "@/lib/floatMotion";
import { accentFor, formatPrice, type Pack } from "@/lib/packs";
import { packsVariant } from "@/lib/packsVariant";
import { PackArt } from "./PackArt";
import { VaultStage } from "./VaultStage";

const subscribeNothing = () => () => {};

/** `?packs=case` or the default; the server and the first client render both say the default. */
function usePacksVariant() {
  return useSyncExternalStore(
    subscribeNothing,
    () => packsVariant(window.location.search),
    () => packsVariant(""),
  );
}

function usePrefersReducedMotion() {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduce(query.matches);
    const on = () => setReduce(query.matches);
    query.addEventListener("change", on);
    return () => query.removeEventListener("change", on);
  }, []);
  return reduce;
}

/**
 * The pack carousel: every pack stands in its own glass case, the centre one large under the spotlight, neighbours turned
 * away in fainter, dimmer cases peeking in from the sides, a faint bloom on the floor that takes the pack's colour.
 * The spotlight and the case settle as a pack comes to the front (`--beam` and each case's `--near`). Works by touch and mouse drag (the pack follows the finger and a
 * flick carries on), by arrow keys and by tapping a neighbour. The position is a spring that keeps its velocity when
 * interrupted. Only transforms and opacity move; with reduced motion the packs switch at once.
 */
/** How many packs on each side of the chosen one are mounted: past 2.6 a slot is fully faded, the rest is room for a flick. */
const RENDER_SPAN = 4;

export function PackCarousel({
  packs,
  index,
  onIndex,
  onOpen,
  leaving,
}: {
  packs: Pack[];
  index: number;
  onIndex: (next: number) => void;
  /** A tap on the centre pack, or Enter: open that pack's own screen. The end of a drag never does. */
  onOpen: (index: number) => void;
  /** The chosen pack is being ripped: neighbours fade away and the centre pack lifts. */
  leaving: boolean;
}) {
  const reduce = usePrefersReducedMotion();
  const variant = usePacksVariant();
  const viewport = useRef<HTMLDivElement>(null);
  const items = useRef<(HTMLDivElement | null)[]>([]);
  const light = useRef<HTMLDivElement>(null);
  const spring = useRef<SpringState>({ pos: index, vel: 0 });
  const target = useRef(index);
  const frame = useRef<number | null>(null);
  const last = useRef(0);
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    t: number;
    start: number;
    lastX: number;
    lastT: number;
    vel: number;
    moved: boolean;
  } | null>(null);
  /** The distance between neighbours in pixels, for turning a drag into packs: read from `--step` as a drag starts. */
  const step = useRef(200);
  const stepProbe = useRef<HTMLDivElement>(null);
  const accents = useMemo(() => packs.map((p) => accentFor(p.price)), [packs]);
  const shown = useRef(index);

  // The spring paints between renders; at rest it writes what the render wrote (`slotCss`), so the server's HTML is the page.
  const apply = useCallback(() => {
    const { pos } = spring.current;
    packs.forEach((_, i) => {
      const el = items.current[i];
      if (!el) return;
      const s = slotCss(i - pos);
      el.style.transform = s.transform;
      el.style.opacity = String(s.opacity);
      el.style.zIndex = String(s.zIndex);
      el.style.visibility = s.visibility;
      // A pack out of sight does not float: thirty packs bobbing at once kept the browser making and dropping thousands of
      // nodes every few seconds (Bombadil's dom_nodes bound, 2026-11-27), for packs nobody can see.
      el.classList.toggle("off-stage", s.opacity === 0);
      el.style.setProperty("--near", s.near);
    });
    if (light.current) {
      light.current.style.background = stageGlow(lightAt(pos, accents));
      light.current.parentElement?.style.setProperty("--beam", beamLevel(pos).toFixed(3));
    }
  }, [packs, accents]);

  // The frame loop paints with the newest `apply`: a loop started before a re-render (the fan measured its spacing, a new list)
  // must not paint the old spacing over the new one. It did, after a chip switch: the remounted fan's first loop held the default
  // spacing and painted it after the measured one, so the packs stood bunched until a drag repainted them (2026-11-26).
  const applyNow = useRef(apply);
  applyNow.current = apply;
  const run = useCallback(() => {
    if (frame.current !== null) return;
    last.current = performance.now();
    const tick = (now: number) => {
      const dt = Math.min((now - last.current) / 1000, 1 / 30);
      last.current = now;
      if (drag.current) {
        frame.current = null;
        return;
      }
      spring.current = springStep(spring.current, target.current, dt);
      applyNow.current();
      if (isSettled(spring.current, target.current)) {
        spring.current = { pos: target.current, vel: 0 };
        applyNow.current();
        frame.current = null;
        return;
      }
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }, []);

  // The float moves a pack by whole device pixels (`floatMotionIn`): the packs are given its two ends and its easing for this
  // screen, and again when the screen's ratio changes (a zoom, another screen).
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    let ratio: MediaQueryList | undefined;
    const set = () => {
      const motion = floatMotionIn(window);
      for (const [name, value] of [
        ["--float-from", motion?.from],
        ["--float-to", motion?.to],
        ["--float-ease", motion?.easing],
      ] as const) {
        if (value) el.style.setProperty(name, value);
        else el.style.removeProperty(name);
      }
      ratio?.removeEventListener("change", set);
      ratio = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      ratio.addEventListener("change", set);
    };
    set();
    return () => ratio?.removeEventListener("change", set);
  }, []);

  // A pack mounted as the choice moves (only packs near `index` exist) is placed before it is painted.
  const mounted = useRef(-1);
  useLayoutEffect(() => {
    mounted.current = index;
    apply();
  }, [apply, index]);

  // The parent changed the selected pack (arrow key, tap, dots): move there.
  useEffect(() => {
    if (drag.current) return;
    target.current = index;
    shown.current = index;
    if (reduce) {
      spring.current = { pos: index, vel: 0 };
      apply();
    } else run();
  }, [index, reduce, apply, run]);

  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
    },
    [],
  );

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current || leaving || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    step.current = stepProbe.current?.getBoundingClientRect().width || step.current;
    drag.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      t: performance.now(),
      start: spring.current.pos,
      lastX: e.clientX,
      lastT: performance.now(),
      vel: 0,
      moved: false,
    };
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    if (!d.moved && Math.abs(dx) < 6) return;
    d.moved = true;
    const now = performance.now();
    const dt = Math.max(now - d.lastT, 1) / 1000;
    d.vel = Math.max(-10, Math.min(10, d.vel * 0.6 + (-(e.clientX - d.lastX) / step.current / dt) * 0.4));
    d.lastX = e.clientX;
    d.lastT = now;
    spring.current = { pos: dragPosition(d.start, dx, step.current, packs.length), vel: 0 };
    apply();
    const nearest = Math.max(0, Math.min(packs.length - 1, Math.round(spring.current.pos)));
    if (nearest !== shown.current) {
      shown.current = nearest;
      onIndex(nearest);
    }
  };

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (d.moved) {
      const next = settleTarget(spring.current.pos, d.vel, packs.length);
      target.current = next;
      spring.current = { ...spring.current, vel: reduce ? 0 : d.vel };
      shown.current = next;
      onIndex(next);
      if (reduce) {
        spring.current = { pos: next, vel: 0 };
        apply();
      } else run();
    } else {
      const kind = classifyPointer({ dx: e.clientX - d.x, dy: e.clientY - d.y, ms: performance.now() - d.t });
      // The pointer is captured by the viewport, so the pack under the finger is found by position.
      const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-pack]");
      const tapped = el ? Number(el.dataset.pack) : undefined;
      const action = tapAction(kind, tapped, index);
      if (action.kind === "open") onOpen(action.index);
      else if (action.kind === "select") onIndex(action.index);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowRight") onIndex(Math.min(index + 1, packs.length - 1));
    else if (e.key === "ArrowLeft") onIndex(Math.max(index - 1, 0));
    else if (e.key === "Home") onIndex(0);
    else if (e.key === "End") onIndex(packs.length - 1);
    else if (e.key === "Enter") onOpen(index);
    else return;
    e.preventDefault();
  };

  return (
    <VaultStage
      className={`carousel packs-${variant}${leaving ? " leaving" : ""}`}
      lightRef={light}
      glow={lightAt(index, accents)}
    >
      <div
        className="carousel-viewport"
        ref={viewport}
        role="slider"
        aria-label="Choose a pack. Use the left and right arrow keys, or swipe. Press Enter to open the pack."
        aria-valuemin={1}
        aria-valuemax={packs.length}
        aria-valuenow={index + 1}
        aria-valuetext={packs[index] ? `${packs[index].name}, ${formatPrice(packs[index].price)}` : undefined}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
      >
        <div className="carousel-step" ref={stepProbe} aria-hidden="true" />
        {packs.map((pack, i) => {
          // Only the packs near the chosen one exist: the rest are out of sight (a slot fades out 2.6 packs away), and thirty
          // mounted packs made the page heavy to remount on every chip switch (Bombadil's dom_nodes bound, 2026-11-27).
          if (Math.abs(i - index) > RENDER_SPAN) return null;
          // Drawn in place during render, so the server's HTML stands right before the page's code runs (ticket 59).
          const slot = slotCss(i - index);
          return (
            <div
              key={pack.code}
              className={slot.opacity === 0 ? "carousel-item off-stage" : "carousel-item"}
              style={
                {
                  transform: slot.transform,
                  opacity: slot.opacity,
                  zIndex: slot.zIndex,
                  visibility: slot.visibility,
                  "--near": slot.near,
                } as CSSProperties
              }
              data-pack={i}
              ref={(el) => {
                items.current[i] = el;
              }}
              aria-hidden={i !== index}
            >
              <div className={i === index ? "pack-lift selected" : "pack-lift"}>
                <div className="vault-case">
                  <div className="vault-pack">
                    <div className="pack-float">
                      <PackArt pack={pack} accent={accents[i] ?? "#fdb52a"} />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
        {/* What a tap on the middle pack does (ticket 124). It is words in the swipe area, not a control: a tap on it is a tap
            on the chosen pack (`data-pack`), a swipe from it is the carousel's, and a screen reader hears the label above. */}
        <span className="pack-cue" data-pack={index} aria-hidden="true">
          See what's inside
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M4 12h15m-6-6 6 6-6 6"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      </div>
      <p className="visually-hidden" aria-live="polite">
        {packs[index]
          ? `Pack ${index + 1} of ${packs.length}: ${packs[index].name}, ${formatPrice(packs[index].price)}`
          : ""}
      </p>
      <div className="dots" aria-hidden="true">
        {dotWindow(packs.length, index).map(({ index: i, size }) => (
          <button
            key={packs[i]?.code ?? i}
            type="button"
            tabIndex={-1}
            className={`dot${i === index ? " on" : ""}${size === "full" ? "" : ` ${size}`}`}
            onClick={() => onIndex(i)}
          />
        ))}
      </div>
    </VaultStage>
  );
}
