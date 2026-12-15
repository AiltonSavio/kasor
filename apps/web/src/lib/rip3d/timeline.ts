export type Phase = "idle" | "torn" | "wind" | "burst" | "rise" | "details" | "flip" | "done";

type Mark = { phase: Exclude<Phase, "idle">; startMs: number };
export const BURST_MS = 2200;
export const NEAREST_MS = 2900;
export const SETTLE_MS = 3000;
const hoverStarts = 3900;
export const FIRST_DETAIL_MS = 3900;
export const DETAIL_MS = 2400;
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
  marks.push({ phase: "flip", startMs: flip }, { phase: "done", startMs: flip + 1300 });
  return marks;
}

export const PHASES = scheduleFor(3);

function ramp(start: number, end: number, ms: number) {
  const t = Math.max(0, Math.min(1, (ms - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

export function exposureAt(ms: number) {
  const tent = (a: number, peak: number, b: number) =>
    ms <= peak ? ramp(a, peak, ms) : 1 - ramp(peak, b, ms);
  return { glow: tent(2450, 2900, 3450) };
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
  t: number;
  elapsed: number;
}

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

export const HOLD_AT_MS = PHASES.find((p) => p.phase === "burst")!.startMs - 1;

/** How long a torn Pack waits at the hold for the Card's art and facts once the Card's screen is ready. */
export const ART_WAIT_MS = 4000;

export const heldElapsed = (elapsedMs: number, cardReady: boolean): number =>
  cardReady ? elapsedMs : Math.min(elapsedMs, HOLD_AT_MS);

export function advanceAfterTear(
  playedMs: number,
  frameMs: number,
  cardReady: boolean,
  skip: boolean,
  phases = PHASES,
): number {
  return heldElapsed(skip ? phases.at(-1)!.startMs : playedMs + frameMs, cardReady);
}
