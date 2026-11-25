import { BPS } from "./money";

const CENT = 10_000n;

/** The Config limits the sheet needs, as the program stores them (USDC in base units, times in seconds). */
export type Limits = {
  maxDrawBps: number;
  feeBps: number;
  minDraw: bigint;
  maxLoan: bigint;
  maxOutstanding: bigint;
  windowBufferSecs: bigint;
  minTimeLeftSecs: bigint;
  maxWindowSecs: bigint;
  longestLoanSecs: bigint | undefined;
};

/** What the spec's limits table says, used only when the Config cannot be read. */
export const SPEC_LIMITS: Limits = {
  maxDrawBps: 7500,
  feeBps: 100,
  minDraw: 10_000_000n,
  maxLoan: 200_000_000n,
  maxOutstanding: 1_000_000_000n,
  windowBufferSecs: 4n * 3600n,
  minTimeLeftSecs: 2n * 3600n,
  maxWindowSecs: 72n * 3600n,
  longestLoanSecs: undefined,
};

export const LEVERAGES = [2, 3, 5, 10] as const;
export type Leverage = (typeof LEVERAGES)[number];
export type Side = "long" | "short";

/**
 * The range a Player may draw against a Card, or undefined when the Card is too small to borrow against. The most is whole cents,
 * rounded down: an amount is typed to the cent, so the sentence, the slider, the chips and the field all name the same top.
 */
export function drawRange(buyback: bigint, limits: Limits): { min: bigint; max: bigint } | undefined {
  const share = (buyback * BigInt(limits.maxDrawBps)) / BPS;
  const cap = share < limits.maxLoan ? share : limits.maxLoan;
  const max = (cap / CENT) * CENT;
  return max >= limits.minDraw ? { min: limits.minDraw, max } : undefined;
}

/** Fee on a Draw, rounded up as the program rounds it. */
export function feeFor(principal: bigint, feeBps: number): bigint {
  return (principal * BigInt(feeBps) + BPS - 1n) / BPS;
}

export function positionSize(principal: bigint, leverage: number): bigint {
  return principal * BigInt(leverage);
}

export type DeadlineResult =
  | { ok: true; deadline: bigint }
  | { ok: false; reason: "window-too-far" | "too-little-time" };

/**
 * The Deadline as `draw` computes it: the end of the Buyback Window minus the buffer, or the Longest Loan after the
 * Draw when that comes first. `now` is the moment of the Draw, in unix seconds.
 */
export function deadlineFor(now: bigint, windowEnd: bigint, limits: Limits): DeadlineResult {
  if (windowEnd <= now || windowEnd > now + limits.maxWindowSecs)
    return { ok: false, reason: "window-too-far" };
  const windowDeadline = windowEnd - limits.windowBufferSecs;
  if (windowDeadline - now < limits.minTimeLeftSecs) return { ok: false, reason: "too-little-time" };
  const loanEnd = limits.longestLoanSecs === undefined ? undefined : now + limits.longestLoanSecs;
  return { ok: true, deadline: loanEnd !== undefined && loanEnd < windowDeadline ? loanEnd : windowDeadline };
}

export type Summary = {
  principal: bigint;
  fee: bigint;
  /** Principal plus fee: what repays the Loan. */
  owed: bigint;
  position: bigint;
  /** What the Player receives if the Card is sold at the Floor and the Loan repaid; never below zero. */
  receiveIfLetGo: bigint;
  deadline: DeadlineResult;
};

export function summarise(input: {
  principal: bigint;
  buyback: bigint;
  leverage: number;
  now: bigint;
  windowEnd: bigint;
  limits: Limits;
}): Summary {
  const { principal, buyback, limits } = input;
  const fee = feeFor(principal, limits.feeBps);
  const owed = principal + fee;
  return {
    principal,
    fee,
    owed,
    position: positionSize(principal, input.leverage),
    receiveIfLetGo: buyback > owed ? buyback - owed : 0n,
    deadline: deadlineFor(input.now, input.windowEnd, limits),
  };
}

/** "2d 21h left", "5h 03m left", "14m left", "Passed". */
export function formatTimeLeft(seconds: bigint): string {
  if (seconds <= 0n) return "Passed";
  const total = Number(seconds);
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h left`;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, "0")}m left`;
  return `${Math.max(minutes, 1)}m left`;
}

/** "Thu 21:00" in the viewer's time zone. */
export function formatDeadline(unixSeconds: bigint, locale = "en-GB"): string {
  const date = new Date(Number(unixSeconds) * 1000);
  const day = date.toLocaleDateString(locale, { weekday: "short" });
  const time = date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false });
  return `${day} ${time}`;
}
