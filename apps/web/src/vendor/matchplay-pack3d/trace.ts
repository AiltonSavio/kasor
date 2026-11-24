/** The part of the tear line the Player has traced, as fractions of the pack's width. */
export interface Trace {
  from: number;
  to: number;
  moved: boolean;
}

/** How much of the line must be traced before the pack rips. */
export const TRACE_TO_RIP = 0.62;
const MOVED_BY = 0.02;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export function traceStart(x: number): Trace {
  const at = clamp01(x);
  return { from: at, to: at, moved: false };
}

export function traceMove(trace: Trace, x: number): { trace: Trace; ripped: boolean } {
  const at = clamp01(x);
  const next: Trace = {
    from: Math.min(trace.from, at),
    to: Math.max(trace.to, at),
    moved:
      trace.moved || Math.abs(at - trace.from) > MOVED_BY || Math.abs(at - trace.to) > MOVED_BY,
  };
  return { trace: next, ripped: next.to - next.from >= TRACE_TO_RIP };
}

/** Lifting the finger: a tap asks us to trace for the Player, a short swipe lets go. */
export function traceEnd(trace: Trace): 'auto' | 'reset' {
  return trace.moved ? 'reset' : 'auto';
}
