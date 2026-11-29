import type { TearControl } from "./tear-control";

/**
 * The dotted line across the seal, drawn on the pack (ticket 57, as on MatchPlay): hidden while the pack is still being paid
 * for, so the Player is not invited to tear what will not open; shown once it can be torn; gone the moment the tear starts.
 */
export type TearLineState = "hidden" | "shown" | "gone";

export function tearLineState(s: { tearable: boolean; tear: TearControl; torn: boolean }): TearLineState {
  if (s.torn || s.tear.mode !== "idle" || s.tear.front > 0) return "gone";
  return s.tearable ? "shown" : "hidden";
}

/** A swipe or a tap may start the tear: the pack is paid for, and it is not already torn or tearing by itself. */
export const canStartTear = (tearable: boolean, tear: TearControl, torn: boolean): boolean =>
  tearable && !torn && tear.mode !== "finish";

export const TEAR_LINE_FADE_IN_MS = 320;
const FADE_OUT_MS = 90;

/** The line's opacity one step later: it fades in when it shows and leaves at once when the tear starts. */
export function tearLineOpacity(opacity: number, state: TearLineState, dtMs: number): number {
  if (state === "shown") return Math.min(1, opacity + dtMs / TEAR_LINE_FADE_IN_MS);
  return Math.max(0, opacity - dtMs / FADE_OUT_MS);
}

const CYCLE_S = 1.9;
const SWEEP = 0.7;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => {
  const k = clamp01((x - a) / (b - a));
  return k * k * (3 - 2 * k);
};
const easeInOut = (t: number) => {
  const k = clamp01(t);
  return k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
};

/**
 * Where along the line (0 the left end, 1 the right) its dashes are drawn darker and thicker, and how strongly. With no finger
 * on the pack the emphasis runs from left to right, the way a tap tears it, then rests; a finger on the pack holds it under the
 * finger. Dark ink, never a light: a bright point on the seal was rejected twice (2026-11-26 and 27).
 */
export function tearLineHint(seconds: number, fingerU?: number): { at: number; strength: number } {
  if (fingerU !== undefined) return { at: clamp01(fingerU), strength: 1 };
  const k = (seconds % CYCLE_S) / CYCLE_S;
  return {
    at: easeInOut(k / SWEEP),
    strength: smooth(0, 0.1, k) * (1 - smooth(SWEEP, 0.85, k)),
  };
}
