"use client";

import { type ReactNode, useEffect, useRef } from "react";

/** One turn of the seats around the pack. Slow enough that a seat's Take or Invite is easy to press. */
const TURN_MS = 36_000;

/**
 * A split's seats circling its pack (ticket 77): an ellipse wide enough that they pass beside the pack, the far half a little
 * smaller and dimmer. The first seat starts at the top. It stops while the pointer or the focus is on it (a
 * seat's button is then still), and stands still under reduced motion. Positions are written to the seats directly each frame.
 */
export function SeatOrbit({
  pack,
  seats,
  backdrop = false,
}: {
  pack: ReactNode;
  seats: ReactNode[];
  /** The seats blur back behind words drawn over them (a full split on a phone): their overlap is meant. */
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
    let held = false;
    let frame = 0;
    const place = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      items.current.forEach((seat, i) => {
        if (!seat) return;
        const rx = Math.max(0, w / 2 - seat.offsetWidth / 2 - 4);
        const ry = Math.max(0, h / 2 - seat.offsetHeight / 2 - 4);
        const angle = -Math.PI / 2 + (i * 2 * Math.PI) / count + turn;
        // depth: 1 at the front (the bottom of the ellipse), -1 at the back
        const depth = Math.sin(angle);
        const near = (depth + 1) / 2;
        seat.style.transform = `translate(-50%, -50%) translate(${Math.cos(angle) * rx}px, ${depth * ry}px) scale(${0.86 + 0.14 * near})`;
        seat.style.opacity = String(0.7 + 0.3 * near);
        seat.style.zIndex = depth >= 0 ? "3" : "1";
      });
    };
    const tick = (now: number) => {
      if (!held) turn += ((now - last) / TURN_MS) * 2 * Math.PI;
      last = now;
      place();
      frame = requestAnimationFrame(tick);
    };
    const hold = () => {
      held = true;
    };
    const release = () => {
      held = el.matches(":hover") || el.contains(document.activeElement);
    };
    const releaseLater = () => setTimeout(release);
    place();
    const resize = new ResizeObserver(place);
    resize.observe(el);
    if (!still) frame = requestAnimationFrame(tick);
    el.addEventListener("pointerenter", hold);
    el.addEventListener("pointerleave", release);
    el.addEventListener("focusin", hold);
    el.addEventListener("focusout", releaseLater);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      el.removeEventListener("pointerenter", hold);
      el.removeEventListener("pointerleave", release);
      el.removeEventListener("focusin", hold);
      el.removeEventListener("focusout", releaseLater);
    };
  }, [count]);

  return (
    <div className="seat-orbit" ref={host} data-layout-ok={backdrop || undefined}>
      <div className="seat-orbit-pack">{pack}</div>
      {seats.map((seat, i) => (
        <div
          // seats keep their places: the i-th seat is always the same answer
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
