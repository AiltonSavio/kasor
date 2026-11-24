export type Phase = "idle" | "torn" | "wind" | "burst" | "rise" | "settle" | "flip" | "done";

/**
 * Milliseconds after the tear. The ticker winds onto the pouch, holds for the card image, folds the foil into its last
 * turn, then opens to crown the arriving slab. The slab rises back first and turns onto the Reveal.
 */
export const PHASES: readonly { phase: Exclude<Phase, "idle">; startMs: number }[] = [
  { phase: "torn", startMs: 0 },
  { phase: "wind", startMs: 800 },
  { phase: "burst", startMs: 2200 },
  { phase: "rise", startMs: 2900 },
  { phase: "settle", startMs: 3900 },
  { phase: "flip", startMs: 4500 },
  { phase: "done", startMs: 5500 },
];

export const RIP_DURATION_MS = PHASES.at(-1)!.startMs;

export interface PhaseClock {
  phase: Phase;
  /** 0 at the start of the phase, 1 at its end. */
  t: number;
  /** ms since the phase began. */
  elapsed: number;
}

/** The phase playing `msSinceRip` after the tear; `null` means the pack is still whole. */
export function phaseAt(msSinceRip: number | null): PhaseClock {
  if (msSinceRip === null) return { phase: "idle", t: 0, elapsed: 0 };
  let index = 0;
  while (index + 1 < PHASES.length && msSinceRip >= PHASES[index + 1]!.startMs) index++;
  const current = PHASES[index]!;
  const next = PHASES[index + 1];
  const elapsed = msSinceRip - current.startMs;
  if (!next) return { phase: current.phase, t: 1, elapsed };
  return { phase: current.phase, t: elapsed / (next.startMs - current.startMs), elapsed };
}

/** The wound pouch waits here until the real Card is ready. */
export const HOLD_AT_MS = PHASES.find((p) => p.phase === "burst")!.startMs - 1;

/** The time the sequence plays at: the real time since the tear, but never past the hold while there is no Card. */
export const heldElapsed = (elapsedMs: number, cardReady: boolean): number =>
  cardReady ? elapsedMs : Math.min(elapsedMs, HOLD_AT_MS);

/** Advance from the frame actually shown. Time spent waiting for the image cannot eat the fold or the reveal. */
export function advanceAfterTear(
  playedMs: number,
  frameMs: number,
  cardReady: boolean,
  skip: boolean,
): number {
  return heldElapsed(skip ? RIP_DURATION_MS : playedMs + frameMs, cardReady);
}
