export const runnerKey = Symbol.for("kasor.packSplitRunner");

/** Whether this server opens Splits. The runner publishes its slot after taking the lock, and a held origin has no timer. */
export function splitLaneRuns() {
  const runner = (globalThis as typeof globalThis & { [runnerKey]?: { timers: unknown[] } })[runnerKey];
  return (runner?.timers.length ?? 0) > 0;
}
