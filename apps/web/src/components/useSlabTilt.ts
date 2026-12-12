import { type KeyboardEvent, type PointerEvent, useEffect, useEffectEvent, useRef } from "react";
import { TAP_SLOP } from "@/lib/cardZoom";

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const angles: Record<string, [number, number]> = {
  ArrowLeft: [-14, 0],
  ArrowRight: [14, 0],
  ArrowUp: [0, -10],
  ArrowDown: [0, 10],
  Escape: [0, 0],
};

/** Keep the hit target and landing box still. Only the picture inside it turns. */
export function useSlabTilt(enabled: boolean) {
  const drag = useRef<{ id: number; x: number; y: number } | undefined>(undefined);
  const moved = useRef(false);
  const target = useRef<HTMLButtonElement>(null);
  function pose(x: number, y: number) {
    const stage = target.current?.parentElement;
    if (!stage) return;
    stage.style.setProperty("--turn", `${x}deg`);
    stage.style.setProperty("--pitch", `${-y}deg`);
    stage.style.setProperty("--shine", `${50 + x * 3}%`);
    stage.toggleAttribute("data-tilted", Boolean(x || y));
  }
  function reset() {
    drag.current = undefined;
    pose(0, 0);
  }
  const clearPose = useEffectEvent(reset);
  useEffect(() => {
    if (!enabled) return;
    const clear = () => clearPose();
    document.addEventListener("visibilitychange", clear);
    window.addEventListener("blur", clear);
    return () => {
      document.removeEventListener("visibilitychange", clear);
      window.removeEventListener("blur", clear);
    };
  }, [enabled]);
  return {
    ref: target,
    "aria-description": "Drag or use the arrow keys to tilt. Escape resets. Press Enter to zoom.",
    onPointerDown(e: PointerEvent<HTMLButtonElement>) {
      if (!e.isPrimary || e.button !== 0) return;
      moved.current = false;
      drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove(e: PointerEvent<HTMLButtonElement>) {
      const start = drag.current;
      if (!start || start.id !== e.pointerId) return;
      const x = e.clientX - start.x,
        y = e.clientY - start.y;
      if (!moved.current && Math.hypot(x, y) < TAP_SLOP) return;
      moved.current = true;
      if (!reduced()) pose(Math.max(-16, Math.min(16, x / 5)), Math.max(-11, Math.min(11, y / 6)));
    },
    onLostPointerCapture: reset,
    onPointerCancel: reset,
    onBlur: reset,
    onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
      const angle = angles[e.key];
      if (!angle || e.altKey || e.ctrlKey || e.metaKey || reduced()) return;
      e.preventDefault();
      pose(...angle);
    },
    shouldZoom(detail: number) {
      reset();
      return detail === 0 || !moved.current;
    },
  };
}
