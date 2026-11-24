import type { Side } from "./pouch";

/** How the Player's finger drives the tear: the front follows the finger along the seal; let go early and it settles back. */
export const FINISH_FROM = 1 / 3;
/** A tap, or a swipe let go past a third, tears the rest by itself in this long. */
export const FINISH_MS = 700;
const MEND_MS = 320;
/** The front never runs faster than this (seal widths a second), so a finger landing mid-pack unzips quickly, not at once. */
const MAX_SPEED = 7;
const DONE_AT = 0.97;

export type TearMode = "idle" | "drag" | "finish" | "mend";
export type TearControl = { side: Side; front: number; target: number; mode: TearMode };

export const idleTear = (): TearControl => ({ side: "left", front: 0, target: 0, mode: "idle" });

/** The corner the tear starts from: the swipe's start, so a swipe to the right unzips from the left. */
export const sideOfSwipe = (dx: number): Side => (dx >= 0 ? "left" : "right");

/** How far along the seal (from the corner it began at) a finger at `xFraction` of the seal's width is. */
export const alongSeal = (side: Side, xFraction: number): number =>
  Math.min(1, Math.max(0, side === "left" ? xFraction : 1 - xFraction));

export function beginDrag(side: Side): TearControl {
  return { side, front: 0, target: 0, mode: "drag" };
}

/** The finger moved: the front's target is wherever the finger is, and never goes back while the finger is down. */
export function dragTo(t: TearControl, xFraction: number): TearControl {
  return { ...t, target: Math.max(t.target, alongSeal(t.side, xFraction)) };
}

/** Finger up: past a third it finishes by itself, short of that it settles back. */
export function letGo(t: TearControl): TearControl {
  return { ...t, mode: t.front >= FINISH_FROM || t.target >= FINISH_FROM ? "finish" : "mend" };
}

/** A tap tears the whole seal from the left corner by itself. */
export const tap = (): TearControl => ({ side: "left", front: 0, target: 1, mode: "finish" });

/** Advance by `dtMs`. `torn` is true the moment the front reaches the far corner. */
export function stepTear(t: TearControl, dtMs: number): { tear: TearControl; torn: boolean } {
  const dt = dtMs / 1000;
  let front = t.front;
  if (t.mode === "drag") {
    const catchUp = Math.min(MAX_SPEED * dt, Math.max(0, t.target - front));
    front += Math.max(catchUp, (t.target - front) * (1 - Math.exp(-dt / 0.05)));
    front = Math.min(front, t.target);
  } else if (t.mode === "finish") {
    front += dtMs / FINISH_MS;
  } else if (t.mode === "mend") {
    front -= dtMs / MEND_MS;
    if (front <= 0) return { tear: { ...t, front: 0, target: 0, mode: "idle" }, torn: false };
  }
  front = Math.min(1, Math.max(0, front));
  if (front >= DONE_AT || (t.mode === "drag" && t.target >= 1 && front >= DONE_AT)) {
    return { tear: { ...t, front: 1, target: 1, mode: "finish" }, torn: true };
  }
  return { tear: { ...t, front }, torn: false };
}
