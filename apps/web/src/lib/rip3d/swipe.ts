export const MOVE_PX = 10;

export type Point = { x: number; y: number };

export function gestureOf(down: Point, now: Point): "tap" | "swipe" | "vertical" {
  const dx = Math.abs(now.x - down.x);
  const dy = Math.abs(now.y - down.y);
  if (Math.max(dx, dy) < MOVE_PX) return "tap";
  return dx >= dy * 0.7 ? "swipe" : "vertical";
}
