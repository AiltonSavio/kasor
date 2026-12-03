import { PACK_FOIL } from "./pouch";
import type { TearControl } from "./tear-control";

export type TearLineState = "dimmed" | "shown" | "gone";

export function tearLineState(s: { tearable: boolean; tear: TearControl; torn: boolean }): TearLineState {
  if (s.torn || s.tear.mode !== "idle" || s.tear.front > 0) return "gone";
  return s.tearable ? "shown" : "dimmed";
}

export const canStartTear = (tearable: boolean, tear: TearControl, torn: boolean): boolean =>
  tearable && !torn && tear.mode !== "finish";

export const TEAR_LINE_ENDS = { from: PACK_FOIL.left - 0.05, to: PACK_FOIL.right + 0.05 } as const;

export const TEAR_LINE_FADE_IN_MS = 320;
const FADE_OUT_MS = 90;
const DIMMED = 0.28;

export function tearLineOpacity(opacity: number, state: TearLineState, dtMs: number): number {
  if (state === "shown") return Math.min(1, opacity + dtMs / TEAR_LINE_FADE_IN_MS);
  if (state === "dimmed")
    return opacity < DIMMED ? Math.min(DIMMED, opacity + dtMs / TEAR_LINE_FADE_IN_MS) : DIMMED;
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

export function tearLineHint(seconds: number, fingerU?: number): { at: number; strength: number } {
  if (fingerU !== undefined) return { at: clamp01(fingerU), strength: 1 };
  const k = (seconds % CYCLE_S) / CYCLE_S;
  return {
    at: easeInOut(k / SWEEP),
    strength: smooth(0, 0.1, k) * (1 - smooth(SWEEP, 0.85, k)),
  };
}
