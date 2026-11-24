/** What a finger on the pack means, wherever on the pack it lands: a tap, a sideways swipe, or an up-down drag. */
export const MOVE_PX = 10;
/** A swipe let go after crossing this much of the pack's width tears the rest by itself. */
export const FINISH_AT = 0.35;

export type Point = { x: number; y: number };

export function gestureOf(down: Point, now: Point): "tap" | "swipe" | "vertical" {
  const dx = Math.abs(now.x - down.x);
  const dy = Math.abs(now.y - down.y);
  if (Math.max(dx, dy) < MOVE_PX) return "tap";
  return dx >= dy * 0.7 ? "swipe" : "vertical";
}

export const finishesOnRelease = (crossed: number): boolean => crossed >= FINISH_AT;
