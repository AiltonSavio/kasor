export const CLOSE_SECS = 3 * 86_400;
export const LAST_SECS = 86_400;

export type CountdownKind = "window" | "loan";
export type CountdownState = "plenty" | "close" | "last" | "ended";
export type Countdown = {
  state: CountdownState;
  time: string;
  label: string;
  left: number | undefined;
};

const ENDED: Record<CountdownKind, string> = { window: "Window closed", loan: "Deadline passed" };
const LABEL: Record<CountdownKind, string> = { window: "left to sell back", loan: "left to repay" };
const two = (n: number) => String(n).padStart(2, "0");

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

export function tickDelay(remaining: number, nowMs: number): number | undefined {
  if (remaining <= 0) return undefined;
  if (remaining <= LAST_SECS) return 1000 - (nowMs % 1000);
  const toMinute = 60_000 - (nowMs % 60_000);
  return Math.min(toMinute, (remaining - LAST_SECS) * 1000);
}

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
