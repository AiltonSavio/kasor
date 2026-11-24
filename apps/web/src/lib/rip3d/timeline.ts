export type Phase = "idle" | "torn" | "tunnel" | "burst" | "rise" | "settle" | "flip" | "done";

/** When each phase of the Rip begins, in ms after the pack is torn. */
export const PHASES: readonly { phase: Exclude<Phase, "idle">; startMs: number }[] = [
  { phase: "torn", startMs: 0 },
  { phase: "tunnel", startMs: 950 },
  { phase: "burst", startMs: 3050 },
  { phase: "rise", startMs: 3800 },
  { phase: "settle", startMs: 4800 },
  { phase: "flip", startMs: 5300 },
  { phase: "done", startMs: 6300 },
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

/** The tunnel's last moment: the clock waits here, pack held and light pulsing, until the real Card has arrived. */
export const HOLD_AT_MS = PHASES.find((p) => p.phase === "burst")!.startMs - 1;

/** The time the sequence plays at: the real time since the tear, but never past the hold while there is no Card. */
export const heldElapsed = (elapsedMs: number, cardReady: boolean): number =>
  cardReady ? elapsedMs : Math.min(elapsedMs, HOLD_AT_MS);
