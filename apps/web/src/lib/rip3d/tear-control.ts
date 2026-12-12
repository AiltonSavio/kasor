import type { Side } from "./pouch";

export const FINISH_FROM = 1 / 3;
export const FINISH_MS = 700;
const MEND_MS = 320;
const MAX_SPEED = 7;
const DONE_AT = 0.97;

export type TearMode = "idle" | "drag" | "finish" | "mend";
export type TearControl = {
  side: Side;
  front: number;
  target: number;
  mode: TearMode;
  start: number;
  travel: number;
};

export const idleTear = (): TearControl => ({
  side: "left",
  start: 0,
  travel: 0,
  front: 0,
  target: 0,
  mode: "idle",
});

export const sideOfSwipe = (dx: number): Side => (dx >= 0 ? "left" : "right");

export const alongSeal = (side: Side, xFraction: number): number =>
  Math.min(1, Math.max(0, side === "left" ? xFraction : 1 - xFraction));

export function beginDrag(side: Side, xFraction = side === "left" ? 0 : 1): TearControl {
  return { side, start: xFraction, travel: 0, front: 0, target: 0, mode: "drag" };
}

export function dragTo(t: TearControl, xFraction: number): TearControl {
  const travel = Math.max(t.travel, (xFraction - t.start) * (t.side === "left" ? 1 : -1));
  // Follow the contact point, but leave the final corner attached
  // until the hand has travelled a third of the width.
  const reach = travel < FINISH_FROM ? DONE_AT - 0.01 : 1;
  return { ...t, travel, target: Math.max(t.target, Math.min(reach, alongSeal(t.side, xFraction))) };
}

export function letGo(t: TearControl): TearControl {
  return { ...t, mode: t.travel >= FINISH_FROM ? "finish" : "mend" };
}

export const tap = (): TearControl => ({
  side: "left",
  start: 0,
  travel: 0,
  front: 0,
  target: 1,
  mode: "finish",
});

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
  if (front >= DONE_AT && t.mode !== "mend") {
    return { tear: { ...t, front: 1, target: 1, mode: "finish" }, torn: true };
  }
  return { tear: { ...t, front }, torn: false };
}
