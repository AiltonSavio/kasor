/**
 * What a paid Pack that has not opened is waiting on, and when its money comes back. Collector Crypt's rules: a Pack
 * opens only within two hours of being made; a paid, unopened Pack is refunded from 2 h 10 min after it was made, on
 * the next hourly run, to the token account that paid. So the refund is expected by 3 h 10 min.
 */
export const OPEN_WINDOW_MS = 2 * 60 * 60_000;
export const REFUND_BY_MS = (3 * 60 + 10) * 60_000;

/**
 * `not-covered`: the machine had no Card for it; the server asks again until `tryUntil`. `not-opened`: its two hours
 * are over. Either way the refund is expected by `refundBy`.
 */
export type PackStuck = { kind: "not-covered" | "not-opened"; tryUntil: number; refundBy: number };

export function packStuck(p: {
  createdAt: number;
  paid: boolean;
  opened: boolean;
  resolved: boolean;
  overdue: boolean;
  notCovered: boolean;
}): PackStuck | undefined {
  if (!p.paid || p.opened || p.resolved) return undefined;
  const times = { tryUntil: p.createdAt + OPEN_WINDOW_MS, refundBy: p.createdAt + REFUND_BY_MS };
  if (p.overdue) return { kind: "not-opened", ...times };
  if (p.notCovered) return { kind: "not-covered", ...times };
  return undefined;
}
