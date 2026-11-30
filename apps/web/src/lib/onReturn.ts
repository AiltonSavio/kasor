type Listens = {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
};

/** Two signals for one return (focus and visibility fire together) inside this many milliseconds make one call. */
const SAME_RETURN_MS = 1000;

/**
 * Calls `then` when the Player comes back to this tab: the window gains focus, or the page becomes visible again. Another tab
 * may have spent or received USDC meanwhile, so what the screen read before is stale. Returns the unsubscribe.
 */
export function onPlayerReturns(
  win: Listens,
  doc: Listens & { visibilityState: string },
  then: () => void,
  now: () => number = Date.now,
): () => void {
  let last = Number.NEGATIVE_INFINITY;
  const fire = () => {
    const at = now();
    if (at - last < SAME_RETURN_MS) return;
    last = at;
    then();
  };
  const onVisibility = () => {
    if (doc.visibilityState === "visible") fire();
  };
  win.addEventListener("focus", fire);
  doc.addEventListener("visibilitychange", onVisibility);
  return () => {
    win.removeEventListener("focus", fire);
    doc.removeEventListener("visibilitychange", onVisibility);
  };
}
