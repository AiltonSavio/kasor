/** Pure parts of the pack carousel: where each pack sits for a given position, how a flick settles, and the spring. */

export type Slot = { x: number; scale: number; rotateY: number; opacity: number; z: number };

/**
 * `d` is how far a pack is from the centre in pack units (0 centred, 1 the next one). `step` is the distance between
 * neighbours in pixels. The centre pack is largest; neighbours turn away, shrink, sit lower in the stack and peek in
 * from the sides, as in the reference.
 */
export function slotFor(d: number, step: number): Slot {
  const a = Math.min(Math.abs(d), 3);
  const sign = d < 0 ? -1 : 1;
  return {
    x: sign * step * (a <= 1 ? a : 1 + (a - 1) * 0.55),
    scale: Math.max(0.55, 1 - 0.24 * Math.min(a, 1.5)),
    rotateY: -sign * Math.min(a, 1.4) * 34 || 0,
    opacity: a >= 2.6 ? 0 : Math.max(0, 1 - 0.3 * a),
    z: 100 - Math.round(a * 10),
  };
}

export type SlotCss = {
  transform: string;
  opacity: number;
  zIndex: number;
  visibility: "hidden" | "visible";
  near: string;
};

/** A number for a CSS string, to four places, so float noise never makes two equal slots differ. */
const fourPlaces = (n: number) => String(Math.round(n * 10_000) / 10_000 || 0);

/**
 * A slot as the browser draws it, with the distance in `--step` units: the CSS works out the step from the window and the case
 * (`.carousel`), so the server draws the carousel right before any width is measured, and React's render and the spring's
 * frames write the same string for the same position.
 */
export function slotCss(d: number): SlotCss {
  const s = slotFor(d, 1);
  return {
    transform: `translate3d(calc(var(--step) * ${fourPlaces(s.x)}), 0, 0) scale(${fourPlaces(s.scale)}) rotateY(${fourPlaces(s.rotateY)}deg)`,
    opacity: Number(fourPlaces(s.opacity)),
    zIndex: s.z,
    visibility: s.opacity === 0 ? "hidden" : "visible",
    near: nearness(d).toFixed(3),
  };
}

/** Where a drag of `dx` pixels leaves the position, with friction past the first and last pack. */
export function dragPosition(start: number, dx: number, step: number, count: number): number {
  const raw = start - dx / step;
  if (raw < 0) return raw * 0.35;
  if (raw > count - 1) return count - 1 + (raw - (count - 1)) * 0.35;
  return raw;
}

/**
 * The pack a release settles on: the position plus a little of the velocity (packs per second), so a quick flick moves
 * on even when the drag was short. Always a whole pack inside the list.
 */
export function settleTarget(pos: number, velocity: number, count: number): number {
  const projected = pos + velocity * 0.18;
  return Math.max(0, Math.min(count - 1, Math.round(projected)));
}

export type SpringState = { pos: number; vel: number };

/** One step of a damped spring towards `target`; stiffness and damping give a small, quick settle. */
export function springStep(
  s: SpringState,
  target: number,
  dt: number,
  stiffness = 190,
  damping = 24,
): SpringState {
  const accel = -stiffness * (s.pos - target) - damping * s.vel;
  const vel = Math.max(-12, Math.min(12, s.vel + accel * dt));
  return { pos: s.pos + vel * dt, vel };
}

export const isSettled = (s: SpringState, target: number) =>
  Math.abs(s.pos - target) < 0.0008 && Math.abs(s.vel) < 0.004;

/** How much a pack at distance `d` from the centre is lit by the spotlight: 1 under it, 0 a pack away. */
export const nearness = (d: number): number => Math.max(0, 1 - Math.abs(d));

/** The beam's strength at a position: full on a pack, dipping to about half between two, so it settles with the case. */
export const beamLevel = (pos: number): number => 1 - 0.9 * Math.abs(pos - Math.round(pos));

export type Rgb = [number, number, number];

export function hexToRgb(hex: string): Rgb {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** The colour of the light behind the carousel at a position between two packs' accents. */
/** The pack's light on the stage: its colour, brightest a little below the middle, fading to nothing at the edge. */
export function stageGlow([r, g, b]: Rgb): string {
  return `radial-gradient(closest-side at 50% var(--glow-y), rgba(${r},${g},${b},0.5), rgba(${r},${g},${b},0.16) 55%, rgba(${r},${g},${b},0) 100%)`;
}

export function lightAt(pos: number, accents: string[]): Rgb {
  if (accents.length === 0) return [255, 255, 255];
  const lo = Math.max(0, Math.min(accents.length - 1, Math.floor(pos)));
  const hi = Math.min(accents.length - 1, lo + 1);
  const t = Math.max(0, Math.min(1, pos - lo));
  const a = hexToRgb(accents[lo] as string);
  const b = hexToRgb(accents[hi] as string);
  return [0, 1, 2].map((i) =>
    Math.round((a[i] as number) + ((b[i] as number) - (a[i] as number)) * t),
  ) as Rgb;
}

export type PointerKind = "tap" | "drag" | "press";

/**
 * What a pointer gesture on the carousel was, from how far and how long it moved. A drag moves the packs and ends on
 * whichever pack it settles on; only a tap (short and still) opens a pack or picks a neighbour. A long press does
 * nothing. A mostly vertical move is the page scrolling, not a tap.
 */
export function classifyPointer(gesture: { dx: number; dy: number; ms: number }): PointerKind {
  const moved = Math.abs(gesture.dx) >= 6 || Math.abs(gesture.dy) >= 10;
  if (moved) return "drag";
  return gesture.ms > 600 ? "press" : "tap";
}

export type TapAction =
  | { kind: "open"; index: number }
  | { kind: "select"; index: number }
  | { kind: "none" };

/** A tap on the centre pack opens it; a tap on a neighbour brings it to the centre; the end of a drag does neither. */
export function tapAction(kind: PointerKind, tapped: number | undefined, current: number): TapAction {
  if (kind !== "tap" || tapped === undefined) return { kind: "none" };
  return tapped === current ? { kind: "open", index: tapped } : { kind: "select", index: tapped };
}
