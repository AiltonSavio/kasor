import { type DrawBinding, type DrawTotals, drawCeiling } from "@card-margin/sdk";
import { NET, NETWORKS } from "./config";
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
  /** The Pool's running totals from the Config, when they were read; the cap on open principal limits a Draw by them. */
  totals?: DrawTotals;
  /** What the Pool's token account holds, when it was read; a Draw cannot pass it. */
  poolFunds?: bigint;
};

/** What the spec's limits table says: devnet's declared Config with its Loan times. The dev screens and tests use it. */
export const SPEC_LIMITS: Limits = {
  ...NETWORKS.devnet.limits,
  minDraw: 5_000_000n,
  windowBufferSecs: 4n * 3600n,
  minTimeLeftSecs: 2n * 3600n,
  maxWindowSecs: 72n * 3600n,
  longestLoanSecs: undefined,
};

/** The Config's Loan amounts a screen states: the share of the Buyback Price, the fee, the cap on one Loan and on all Loans. */
export type LoanTerms = Pick<Limits, "maxDrawBps" | "feeBps" | "maxLoan" | "maxOutstanding">;

/** This network's declared Config (`NETWORKS` in lib/config): what a screen states until the live Config is read. */
export const DECLARED_LIMITS: LoanTerms = NET.limits;

export const LEVERAGES = [2, 3, 5, 10] as const;
export type Leverage = (typeof LEVERAGES)[number];
export type Side = "long" | "short";

/**
 * The range a Player may draw against a Card and the limit that sets its top: the Card's share of its price, the largest single
 * Loan, what the Pool's cap leaves, or what the Pool holds (one helper in the SDK, the one the Attestor's cap check uses). The most
 * is whole cents, rounded down: an amount is typed to the cent, so the sentence, the slider, the chips and the field name the same
 * top. The range is undefined when what is left is below the smallest Draw.
 */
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

/**
 * The amount's bounds on the Perps tab: the Loan's own, with the lowest raised to the $10 a perp trade needs. Undefined when the
 * most this Card can borrow is under that, although a prediction (from $5) may still fit.
 */
export function perpsRange(range: { min: bigint; max: bigint }): { min: bigint; max: bigint } | undefined {
  const min = range.min > PERPS_MIN_COLLATERAL ? range.min : PERPS_MIN_COLLATERAL;
  return min > range.max ? undefined : { min, max: range.max };
}

/** The range a Player may draw against a Card, or undefined when too little can be borrowed. */
export function drawRange(buyback: bigint, limits: Limits): { min: bigint; max: bigint } | undefined {
  return drawLimit(buyback, limits).range;
}

/** A few words for the limit when it is not the Card's own; the Card's is what the sentence already says. */
export function limitReason(binding: DrawBinding): string | undefined {
  if (binding === "pool") return "Limited by what the Pool can lend now.";
  if (binding === "total") return "Limited by the Pool's lending cap right now.";
  if (binding === "loan") return "Limited by the largest single Loan.";
  return undefined;
}

/** The sentence for a range that does not exist: the Card is too small, or the Pool cannot lend the smallest Draw. */
export function tooLittleToBorrow(binding: DrawBinding, smallest: string): string {
  if (binding === "pool" || binding === "total")
    return `The Pool cannot lend the smallest amount, ${smallest}, right now. Try again later.`;
  return `This Card is too small to borrow against: the smallest amount to borrow is ${smallest}.`;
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
