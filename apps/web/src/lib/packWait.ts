/**
 * What a paid Pack that has not opened is waiting on, and when its money comes back. Collector Crypt's rules: a Pack
 * opens only within two hours of being made; a paid, unopened Pack is refunded from 2 h 10 min after it was made, on
 * the next hourly run, to the token account that paid (not when that account was closed). So the refund is expected by
 * 3 h 10 min.
 */
export const OPEN_WINDOW_MS = 2 * 60 * 60_000;
export const REFUND_BY_MS = (3 * 60 + 10) * 60_000;
/** The earliest a refund can have been paid: the first hourly run after 2 h 10 min. */
export const REFUND_FROM_MS = (2 * 60 + 10) * 60_000;

/**
 * `not-covered`: the machine had no Card for it; the server asks again until `tryUntil`. `not-opened`: its two hours
 * are over; the refund is expected by `refundBy`. `refunded`: the refund was recorded. `checking`: Kasor wrote it off
 * and looks into it by hand.
 */
export type PackStuck =
  | { kind: "not-covered" | "not-opened"; tryUntil: number; refundBy: number }
  | { kind: "refunded"; refund: string | null }
  | { kind: "checking" };

/** One Purchase as this rule reads it, at `now`. */
export type PackWaitFacts = {
  createdAt: number;
  paid: boolean;
  opened: boolean;
  resolution: "refunded" | "written-off" | null;
  refund: string | null;
  overdue: boolean;
  notCovered: boolean;
  now: number;
};

export function packStuck(p: PackWaitFacts): PackStuck | undefined {
  if (!p.paid) return undefined;
  if (p.resolution === "refunded") return { kind: "refunded", refund: p.refund };
  if (p.resolution === "written-off") return { kind: "checking" };
  if (p.opened) return undefined;
  const times = { tryUntil: p.createdAt + OPEN_WINDOW_MS, refundBy: p.createdAt + REFUND_BY_MS };
  if (p.overdue || p.now >= times.tryUntil) return { kind: "not-opened", ...times };
  if (p.notCovered) return { kind: "not-covered", ...times };
  return undefined;
}
