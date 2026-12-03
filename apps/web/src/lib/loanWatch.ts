export function loanPollDelayMs(deadline: bigint, nowSeconds: bigint): number {
  const near = nowSeconds >= deadline - 30n && nowSeconds <= deadline + 600n;
  return near ? 1_500 : 10_000;
}

export function watchLoan(deps: {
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
    } catch {}
    if (!stopped) handle = setTimer(tick, loanPollDelayMs(deps.deadline, deps.nowSeconds()));
  };
  handle = setTimer(tick, loanPollDelayMs(deps.deadline, deps.nowSeconds()));
  return () => {
    stopped = true;
    if (handle !== undefined) clearTimer(handle);
  };
}
