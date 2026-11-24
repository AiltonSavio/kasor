/**
 * How long to wait before reading a drawn Loan again: often around the Deadline, when the Bot may sell the Card at any
 * moment, and now and then otherwise. The Bot settled Loan 75 four seconds after its Deadline, so the window opens a little
 * before it and stays open for a few minutes after.
 */
export function loanPollDelayMs(deadline: bigint, nowSeconds: bigint): number {
  const near = nowSeconds >= deadline - 30n && nowSeconds <= deadline + 600n;
  return near ? 1_500 : 10_000;
}

/**
 * Watches an open Loan: reads it again on a timer and calls `onClosed` once, as soon as it is gone, then stops. A read
 * that fails is skipped and tried again; it never reports the Loan closed.
 */
export function watchLoan(deps: {
  /** The Loan now: the Loan itself, or null when its account no longer exists. */
  read: () => Promise<{ deadline: bigint } | null>;
  onClosed: () => void;
  deadline: bigint;
  nowSeconds: () => bigint;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}): () => void {
  const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
  let stopped = false;
  let handle: unknown;
  const tick = async () => {
    handle = undefined;
    if (stopped) return;
    try {
      const loan = await deps.read();
      if (stopped) return;
      if (loan === null) {
        stopped = true;
        deps.onClosed();
        return;
      }
    } catch {
      // the chain could not be read this time: the Loan is not reported closed on a failed read
    }
    if (!stopped) handle = setTimer(tick, loanPollDelayMs(deps.deadline, deps.nowSeconds()));
  };
  handle = setTimer(tick, loanPollDelayMs(deps.deadline, deps.nowSeconds()));
  return () => {
    stopped = true;
    if (handle !== undefined) clearTimer(handle);
  };
}
