import { type DrawBinding, type DrawTotals, drawCeiling } from "@kasor/sdk";
import { NET, NETWORKS } from "./config";
import { BPS } from "./money";

const CENT = 10_000n;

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
  totals?: DrawTotals;
  poolFunds?: bigint;
};

export const SPEC_LIMITS: Limits = {
  ...NETWORKS.devnet.limits,
  minDraw: 5_000_000n,
  windowBufferSecs: 4n * 3600n,
  minTimeLeftSecs: 2n * 3600n,
  maxWindowSecs: 72n * 3600n,
  longestLoanSecs: undefined,
};

export type LoanTerms = Pick<Limits, "maxDrawBps" | "feeBps" | "maxLoan" | "maxOutstanding">;

export const DECLARED_LIMITS: LoanTerms = NET.limits;

export const LEVERAGES = [2, 3, 5, 10] as const;
export type Leverage = (typeof LEVERAGES)[number];
export type Side = "long" | "short";

export function drawLimit(
  buyback: bigint,
  limits: Limits,
): { range: { min: bigint; max: bigint } | undefined; binding: DrawBinding } {
  const { max: ceiling, binding } = drawCeiling({
    cardShare: (buyback * BigInt(limits.maxDrawBps)) / BPS,
    maxLoan: limits.maxLoan,
    totals: limits.totals,
    poolFunds: limits.poolFunds,
  });
  const max = (ceiling / CENT) * CENT;
  return { binding, range: max >= limits.minDraw ? { min: limits.minDraw, max } : undefined };
}

/** Jupiter Perps opens a position only with at least $10 of collateral, and the borrowed amount is the collateral. */
export const PERPS_MIN_COLLATERAL = 10_000_000n;

export function perpsRange(range: { min: bigint; max: bigint }): { min: bigint; max: bigint } | undefined {
  const min = range.min > PERPS_MIN_COLLATERAL ? range.min : PERPS_MIN_COLLATERAL;
  return min > range.max ? undefined : { min, max: range.max };
}

export function drawRange(buyback: bigint, limits: Limits): { min: bigint; max: bigint } | undefined {
  return drawLimit(buyback, limits).range;
}

export function limitReason(binding: DrawBinding): string | undefined {
  if (binding === "pool") return "Limited by what the Pool can lend now.";
  if (binding === "total") return "Limited by the Pool's lending cap right now.";
  if (binding === "loan") return "Limited by the largest single Loan.";
  return undefined;
}

export function tooLittleToBorrow(binding: DrawBinding, smallest: string): string {
  if (binding === "pool" || binding === "total")
    return `The Pool cannot lend the smallest amount, ${smallest}, right now. Try again later.`;
  return `This Card is too small to borrow against: the smallest amount to borrow is ${smallest}.`;
}

export function feeFor(principal: bigint, feeBps: number): bigint {
  return (principal * BigInt(feeBps) + BPS - 1n) / BPS;
}

export function positionSize(principal: bigint, leverage: number): bigint {
  return principal * BigInt(leverage);
}

export type DeadlineResult =
  | { ok: true; deadline: bigint }
  | { ok: false; reason: "window-too-far" | "too-little-time" };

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
  owed: bigint;
  position: bigint;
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

export function formatDeadline(unixSeconds: bigint, locale = "en-GB"): string {
  const date = new Date(Number(unixSeconds) * 1000);
  const day = date.toLocaleDateString(locale, { weekday: "short" });
  const time = date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false });
  return `${day} ${time}`;
}
