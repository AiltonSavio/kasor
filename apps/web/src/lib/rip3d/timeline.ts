export type Phase = "idle" | "torn" | "wind" | "burst" | "rise" | "details" | "flip" | "done";

type Mark = { phase: Exclude<Phase, "idle">; startMs: number };
/** The pack bursts here; the slab leaves it at the same moment, back first, and comes toward the viewer. */
export const BURST_MS = 2200;
/** The slab is nearest the viewer and the glow fills the frame; from here it settles into its hover. */
export const NEAREST_MS = 2900;
export const SETTLE_MS = 3000;
const hoverStarts = 3900;
export const FIRST_DETAIL_MS = 3900;
export const DETAIL_MS = 1200;
const firstDetail = FIRST_DETAIL_MS;
const detailDuration = DETAIL_MS;

export function scheduleFor(detailCount: number): Mark[] {
  const flip = Math.max(hoverStarts, firstDetail + detailDuration * detailCount);
  const marks: Mark[] = [
    { phase: "torn", startMs: 0 },
    { phase: "wind", startMs: 800 },
    { phase: "burst", startMs: BURST_MS },
    { phase: "rise", startMs: SETTLE_MS },
  ];
  if (detailCount) marks.push({ phase: "details", startMs: hoverStarts });
  marks.push({ phase: "flip", startMs: flip }, { phase: "done", startMs: flip + 1100 });
  return marks;
}

export const PHASES = scheduleFor(3);

function ramp(start: number, end: number, ms: number) {
  const t = Math.max(0, Math.min(1, (ms - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

/**
 * The slab's own glow: it grows around the card as it comes out of the pack until it fills the frame, then falls back onto the
 * card, which is already there. `glow` is how far it has spread (0 at the card's edge, 1 over the whole frame); `white` is
 * how solid it is.
 */
export function exposureAt(ms: number) {
  // A peak, not a plateau: the glow spreads while the foil is still in view, is solid white for an instant, and recedes.
  const tent = (a: number, peak: number, b: number) =>
    ms <= peak ? ramp(a, peak, ms) : 1 - ramp(peak, b, ms);
  return { glow: tent(2450, 2900, 3450), white: tent(2560, 2900, 3330) ** 1.6 };
}

export function detailAt(ms: number, count: number) {
  const elapsed = ms - firstDetail;
  const index = Math.floor(elapsed / detailDuration);
  if (index < 0 || index >= count) return null;
  const local = elapsed % detailDuration;
  const enter = ramp(0, 380, local);
  const exit = ramp(detailDuration - 220, detailDuration, local);
  return { index, local, enter, exit, opacity: enter * (1 - exit) };
}

export const RIP_DURATION_MS = PHASES.at(-1)!.startMs;

export interface PhaseClock {
  phase: Phase;
  /** 0 at the start of the phase, 1 at its end. */
  t: number;
  /** ms since the phase began. */
  elapsed: number;
}

/** The phase playing `msSinceRip` after the tear; `null` means the pack is still whole. */
export function phaseAt(msSinceRip: number | null, phases = PHASES): PhaseClock {
  if (msSinceRip === null) return { phase: "idle", t: 0, elapsed: 0 };
  let index = 0;
  while (index + 1 < phases.length && msSinceRip >= phases[index + 1]!.startMs) index++;
  const current = phases[index]!;
  const next = phases[index + 1];
  const elapsed = msSinceRip - current.startMs;
  if (!next) return { phase: current.phase, t: 1, elapsed };
  return { phase: current.phase, t: elapsed / (next.startMs - current.startMs), elapsed };
}

/** The airborne pouch waits here until the real Card is ready. */
export const HOLD_AT_MS = PHASES.find((p) => p.phase === "burst")!.startMs - 1;

/** The time the sequence plays at: the real time since the tear, but never past the hold while there is no Card. */
export const heldElapsed = (elapsedMs: number, cardReady: boolean): number =>
  cardReady ? elapsedMs : Math.min(elapsedMs, HOLD_AT_MS);

/** Advance from the frame actually shown. Time spent waiting for the image cannot skip the burst or the reveal. */
export function advanceAfterTear(
  playedMs: number,
  frameMs: number,
  cardReady: boolean,
  skip: boolean,
  phases = PHASES,
): number {
  return heldElapsed(skip ? phases.at(-1)!.startMs : playedMs + frameMs, cardReady);
}
