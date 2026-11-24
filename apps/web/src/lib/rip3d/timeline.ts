export type Phase = "idle" | "torn" | "wind" | "burst" | "rise" | "details" | "flip" | "done";

type Mark = { phase: Exclude<Phase, "idle">; startMs: number };
export const SLAB_STARTS_MS = 3190;
const riseEnds = 4040;
const firstDetail = 3600;
const detailDuration = 1280;

export function scheduleFor(detailCount: number): Mark[] {
  const flip = Math.max(riseEnds, firstDetail + detailDuration * detailCount);
  const marks: Mark[] = [
    { phase: "torn", startMs: 0 },
    { phase: "wind", startMs: 800 },
    { phase: "burst", startMs: 2200 },
    { phase: "rise", startMs: SLAB_STARTS_MS },
  ];
  if (detailCount) marks.push({ phase: "details", startMs: riseEnds });
  marks.push({ phase: "flip", startMs: flip }, { phase: "done", startMs: flip + 1000 });
  return marks;
}

export const PHASES = scheduleFor(3);

function ramp(start: number, end: number, ms: number) {
  const t = Math.max(0, Math.min(1, (ms - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

export function exposureAt(ms: number) {
  return {
    silhouette: ramp(2200, 2330, ms) * (1 - ramp(2960, 2990, ms)),
    white: ramp(2690, 2960, ms) * (1 - ramp(3160, 3580, ms)),
  };
}

export function detailAt(ms: number, count: number) {
  const elapsed = ms - firstDetail;
  const index = Math.floor(elapsed / detailDuration);
  if (index < 0 || index >= count) return null;
  const local = elapsed % detailDuration;
  return { index, opacity: ramp(0, 160, local) * (1 - ramp(detailDuration - 150, detailDuration, local)) };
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
