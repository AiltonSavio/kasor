type Listens = {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
};

const SAME_RETURN_MS = 1000;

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
