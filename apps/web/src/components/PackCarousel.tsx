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
import { accentFor, formatPrice } from "@/lib/packs";
import { packsVariant } from "@/lib/packsVariant";
import { preloadVault } from "@/lib/stageArt";
import { PackArt, type PackArtwork } from "./PackArt";
import { VaultStage } from "./VaultStage";

const subscribeNothing = () => () => {};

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

const RENDER_SPAN = 4;

export function PackCarousel({
  packs,
  index,
  onIndex,
  onOpen,
  sealPath,
  sealImage,
  sealName,
  onIntent,
  leaving,
  sizes = "min(41.44vw, clamp(99px, calc((100svh - 480px) * 0.3864), 246px), 246px)",
}: {
  packs: readonly PackArtwork[];
  index: number;
  onIndex: (next: number) => void;
  onOpen: (index: number) => void;
  sealPath?: string;
  sealImage?: string;
  sealName?: string;
  onIntent?: (index: number) => void;
  leaving: boolean;
  /** How wide the Pack's picture is drawn, for the browser to pick a file: a screen that sizes the Pack its own way says so. */
  sizes?: string;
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
    selected: number;
    lastX: number;
    lastT: number;
    vel: number;
    moved: boolean;
    vertical: boolean;
  } | null>(null);
  const step = useRef(200);
  const stepProbe = useRef<HTMLDivElement>(null);
  const accents = useMemo(() => packs.map((p) => accentFor(p.price)), [packs]);
  const shown = useRef(index);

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
      el.classList.toggle("off-stage", s.opacity === 0);
      el.style.setProperty("--near", s.near);
    });
    if (light.current) {
      light.current.style.background = stageGlow(lightAt(pos, accents));
      light.current.parentElement?.style.setProperty("--beam", beamLevel(pos).toFixed(3));
    }
  }, [packs, accents]);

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
      const paused = document.hidden || document.documentElement.classList.contains("dialog-open");
      if (!paused) spring.current = springStep(spring.current, target.current, dt);
      if (paused || isSettled(spring.current, target.current)) {
        spring.current = { pos: target.current, vel: 0 };
        applyNow.current();
        frame.current = null;
        return;
      }
      applyNow.current();
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }, []);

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

  const mounted = useRef(-1);
  useLayoutEffect(() => {
    mounted.current = index;
    apply();
  }, [apply, index]);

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

  const clearFoil = () => {
    viewport.current?.style.removeProperty("--foil-x");
  };

  const lightWrapper = (e: PointerEvent<HTMLDivElement>) => {
    if (reduce || leaving || drag.current) return;
    const wrapper = (e.target as Element).closest(".selected .vault-pack");
    if (!wrapper) return clearFoil();
    const { left, width } = wrapper.getBoundingClientRect();
    if (width)
      e.currentTarget.style.setProperty("--foil-x", `${Math.round((100 * (e.clientX - left)) / width)}%`);
  };

  useEffect(() => {
    const el = viewport.current;
    const reset = () => {
      el?.style.removeProperty("--foil-x");
      el?.classList.toggle("page-hidden", document.hidden);
    };
    reset();
    document.addEventListener("visibilitychange", reset);
    return () => document.removeEventListener("visibilitychange", reset);
  }, []);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current || leaving || (e.pointerType === "mouse" && e.button !== 0)) return;
    lightWrapper(e);
    const under = (e.target as Element).closest<HTMLElement>("[data-pack]");
    if (under && onIntent) onIntent(Number(under.dataset.pack));
    e.currentTarget.setPointerCapture(e.pointerId);
    step.current = stepProbe.current?.getBoundingClientRect().width || step.current;
    drag.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      t: performance.now(),
      start: spring.current.pos,
      selected: index,
      lastX: e.clientX,
      lastT: performance.now(),
      vel: 0,
      moved: false,
      vertical: false,
    };
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return lightWrapper(e);
    if (d.id !== e.pointerId || d.vertical) return;
    const dx = e.clientX - d.x;
    if (!d.moved) {
      const dy = Math.abs(e.clientY - d.y);
      if (dy >= 6 && dy > Math.abs(dx)) {
        d.vertical = true;
        clearFoil();
        return;
      }
      if (Math.abs(dx) < 6) return;
      clearFoil();
    }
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
    clearFoil();
    if (d.vertical || e.type === "pointercancel") {
      spring.current = { pos: d.selected, vel: 0 };
      target.current = d.selected;
      if (shown.current !== d.selected) {
        shown.current = d.selected;
        onIndex(d.selected);
      }
      apply();
      return;
    }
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
      const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-pack]");
      const tapped = el ? Number(el.dataset.pack) : undefined;
      const action = tapAction(kind, tapped, index);
      if (action.kind === "open") onOpen(action.index);
      else if (action.kind === "select") onIndex(action.index);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    clearFoil();
    if (e.key === "ArrowRight") onIndex(Math.min(index + 1, packs.length - 1));
    else if (e.key === "ArrowLeft") onIndex(Math.max(index - 1, 0));
    else if (e.key === "Home") onIndex(0);
    else if (e.key === "End") onIndex(packs.length - 1);
    else if (e.key === "Enter") onOpen(index);
    else return;
    e.preventDefault();
  };

  if (variant === "case") preloadVault(["case"]);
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
        onPointerLeave={clearFoil}
        onKeyDown={onKeyDown}
      >
        <div className="carousel-step" ref={stepProbe} aria-hidden="true" />
        {packs.map((pack, i) => {
          if (Math.abs(i - index) > RENDER_SPAN) return null;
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
                      <PackArt
                        pack={pack}
                        sealPath={sealPath}
                        sealImage={sealImage}
                        sealName={sealName}
                        priority={i === index ? "high" : "low"}
                        sizes={sizes}
                        accent={accents[i] ?? "#fdb52a"}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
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
