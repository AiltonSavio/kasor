"use client";

import { type ReactNode, useEffect, useRef } from "react";
import { type OrbitHold, orbitHeld, orbitHoldAfter } from "@/lib/packSplit/orbitHold";

const TURN_MS = 36_000;

export function SeatOrbit({
  pack,
  seats,
  backdrop = false,
}: {
  pack: ReactNode;
  seats: ReactNode[];
  backdrop?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const items = useRef<(HTMLDivElement | null)[]>([]);
  const count = seats.length;

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let turn = 0;
    let last = performance.now();
    let hold: OrbitHold = { hovered: false, keyboard: false };
    let frame = 0;
    const place = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      items.current.forEach((seat, i) => {
        if (!seat) return;
        const rx = Math.max(0, w / 2 - seat.offsetWidth / 2 - 4);
        const ry = Math.max(0, h / 2 - seat.offsetHeight / 2 - 4);
        const angle = -Math.PI / 2 + (i * 2 * Math.PI) / count + turn;
        const depth = Math.sin(angle);
        const near = (depth + 1) / 2;
        seat.style.transform = `translate(-50%, -50%) translate(${Math.cos(angle) * rx}px, ${depth * ry}px) scale(${0.86 + 0.14 * near})`;
        seat.style.opacity = String(0.7 + 0.3 * near);
        seat.style.zIndex = depth >= 0 ? "3" : "1";
      });
    };
    const tick = (now: number) => {
      if (!orbitHeld(hold)) turn += ((now - last) / TURN_MS) * 2 * Math.PI;
      last = now;
      place();
      frame = requestAnimationFrame(tick);
    };
    const pointer = (event: PointerEvent) => {
      hold = orbitHoldAfter(hold, {
        type: event.type === "pointerenter" ? "pointerenter" : "pointerleave",
        pointer: event.pointerType,
      });
    };
    const focus = () => {
      hold = orbitHoldAfter(hold, {
        type: "focus",
        keyboardInside: el.querySelector(":focus-visible") !== null,
      });
    };
    const focusLater = () => setTimeout(focus);
    place();
    const resize = new ResizeObserver(place);
    resize.observe(el);
    if (!still) frame = requestAnimationFrame(tick);
    el.addEventListener("pointerenter", pointer);
    el.addEventListener("pointerleave", pointer);
    el.addEventListener("focusin", focus);
    el.addEventListener("focusout", focusLater);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      el.removeEventListener("pointerenter", pointer);
      el.removeEventListener("pointerleave", pointer);
      el.removeEventListener("focusin", focus);
      el.removeEventListener("focusout", focusLater);
    };
  }, [count]);

  return (
    <div className="seat-orbit" ref={host} data-layout-ok={backdrop || undefined}>
      <div className="seat-orbit-pack">{pack}</div>
      {seats.map((seat, i) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: a seat's index is its answer
          key={i}
          className="seat-orbit-seat"
          ref={(node) => {
            items.current[i] = node;
          }}
        >
          {seat}
        </div>
      ))}
    </div>
  );
}
