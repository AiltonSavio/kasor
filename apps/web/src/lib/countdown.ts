/** Three days or less left: the countdown turns amber. */
export const CLOSE_SECS = 3 * 86_400;
/** Under a day left: it shows a live hh:mm:ss. */
export const LAST_SECS = 86_400;

export type CountdownKind = "window" | "loan";
export type CountdownState = "plenty" | "close" | "last" | "ended";
export type Countdown = {
  state: CountdownState;
  /** "29d 23h", "05:42:10", or the ended words. */
  time: string;
  /** "left to sell back" or "left to repay"; empty once ended. */
  label: string;
  /** The share of the time still left, 0 to 1, for the bar; undefined when the start is not known. */
  left: number | undefined;
};

const ENDED: Record<CountdownKind, string> = { window: "Window closed", loan: "Deadline passed" };
const LABEL: Record<CountdownKind, string> = { window: "left to sell back", loan: "left to repay" };
const two = (n: number) => String(n).padStart(2, "0");

/**
 * A Buyback Window or a Loan's Deadline as the countdown shows it. Times are unix seconds. Plenty of time and close (three days or
 * less) read in days and hours; the last day reads hh:mm:ss; then the window is closed or the Deadline passed.
 */
export function countdown(p: {
  endsAt: number;
  startsAt?: number;
  now: number;
  kind: CountdownKind;
}): Countdown {
  const remaining = Math.floor(p.endsAt - p.now);
  const length = p.startsAt === undefined ? undefined : p.endsAt - p.startsAt;
  const left =
    length === undefined || !(length > 0) ? undefined : Math.min(1, Math.max(0, remaining / length));
  if (remaining <= 0)
    return { state: "ended", time: ENDED[p.kind], label: "", left: left === undefined ? undefined : 0 };
  if (remaining < LAST_SECS) {
    const h = Math.floor(remaining / 3600);
    const m = Math.floor((remaining % 3600) / 60);
    return { state: "last", time: `${two(h)}:${two(m)}:${two(remaining % 60)}`, label: LABEL[p.kind], left };
  }
  const days = Math.floor(remaining / 86_400);
  const hours = Math.floor((remaining % 86_400) / 3600);
  return {
    state: remaining <= CLOSE_SECS ? "close" : "plenty",
    time: `${days}d ${hours}h`,
    label: LABEL[p.kind],
    left,
  };
}

/**
 * How long until the figure can next change, in ms: to the next second in the last day, to the next minute before it (never past
 * the moment the last day starts), nothing once ended. `remaining` is in seconds, `nowMs` the clock.
 */
export function tickDelay(remaining: number, nowMs: number): number | undefined {
  if (remaining <= 0) return undefined;
  if (remaining <= LAST_SECS) return 1000 - (nowMs % 1000);
  const toMinute = 60_000 - (nowMs % 60_000);
  return Math.min(toMinute, (remaining - LAST_SECS) * 1000);
}

/** Calls `onTick` each time the countdown to `endsAtMs` can change, until it ends; returns a stop function. */
export function startTicker(endsAtMs: number, onTick: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    const now = Date.now();
    const delay = tickDelay(Math.ceil((endsAtMs - now) / 1000), now);
    if (delay === undefined) return;
    timer = setTimeout(() => {
      onTick();
      schedule();
    }, delay);
  };
  schedule();
  return () => {
    if (timer !== undefined) clearTimeout(timer);
  };
}
