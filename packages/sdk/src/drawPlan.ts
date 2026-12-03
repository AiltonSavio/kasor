/**
 * The Draw plan: what a Draw settles on before any money moves, its fee and its Deadline, or the program's error that refuses it.
 * It mirrors `engine::plan_draw_at` check for check, in the program's order, with the time passed in. The cases in
 * programs/kasor/tests/cases/draw_plan.json hold the two together (ADR 0008). USDC in base units, times in unix seconds.
 */

import { unwrapOption } from "@solana/kit";
import type { Limits } from "./generated";

const BPS = 10_000n;
const U64_MAX = 2n ** 64n - 1n;
const I64_MIN = -(2n ** 63n);
const I64_MAX = 2n ** 63n - 1n;

/** The Config's Loan settings (`Config.limits`). */
export type DrawLimits = {
  maxDrawBps: number;
  feeBps: number;
  minDraw: bigint;
  maxLoan: bigint;
  maxOutstanding: bigint;
  windowBufferSecs: bigint;
  minTimeLeftSecs: bigint;
  maxWindowSecs: bigint;
  /** Undefined: the Deadline follows the Buyback Window only. */
  longestLoanSecs: bigint | undefined;
};

/** The Config's Loan settings as the plan reads them, the Longest Loan unwrapped from its `Option`. */
export function drawLimitsOf(limits: Limits): DrawLimits {
  return { ...limits, longestLoanSecs: unwrapOption(limits.longestLoanSecs) ?? undefined };
}

/** The Config's running totals that count against `maxOutstanding`. */
export type DrawTotals = { outstandingPrincipal: bigint; forfeitedUnpaid: bigint };

/** What the Player signs: the principal, the end of the Buyback Window, and the earliest Deadline and highest fee accepted. */
export type DrawRequest = { principal: bigint; windowEnd: bigint; minDeadline: bigint; maxFee: bigint };

export type DrawPlanInput = {
  limits: DrawLimits;
  totals: DrawTotals;
  request: DrawRequest;
  quote: { price: bigint; expiresAt: bigint };
  now: bigint;
};

/** The program's errors a Draw plan can end in, in the order it checks them. */
export type DrawPlanError =
  | "QuoteExpired"
  | "WindowEndOutOfBounds"
  | "TooLittleTimeLeft"
  | "DeadlineBelowMin"
  | "BelowSmallestDraw"
  | "AboveShareLimit"
  | "AboveLoanCap"
  | "AboveTotalCap"
  | "FeeAboveMax";

/**
 * Which of an error's two causes it was, where the program gives both one name: the window already ended (not too far off), or
 * the open principal fits under the cap and the forfeited principal not yet paid back tips it over.
 */
export type DrawRefusalCause = "window-ended" | "forfeited-principal";

export type DrawRefusal = { ok: false; error: DrawPlanError; cause?: DrawRefusalCause };
export type DrawPlan = { ok: true; fee: bigint; deadline: bigint } | DrawRefusal;
export type DrawDeadline = { ok: true; deadline: bigint } | DrawRefusal;

const refuse = (error: DrawPlanError, cause?: DrawRefusalCause): DrawRefusal =>
  cause ? { ok: false, error, cause } : { ok: false, error };
const i64 = (n: bigint) => (n >= I64_MIN && n <= I64_MAX ? n : undefined);

/** `rules::share_of`: `floor(amount * bps / 10_000)`. */
export const shareOf = (amount: bigint, bps: number): bigint => (amount * BigInt(bps)) / BPS;

/** The fee on a principal, rounded up (`rules::share_of_rounded_up`). */
export const drawFee = (principal: bigint, feeBps: number): bigint =>
  (principal * BigInt(feeBps) + BPS - 1n) / BPS;

/** The Deadline a Draw at `now` gets: the window's end less the buffer, or the Longest Loan when that ends first. */
export function drawDeadline(input: {
  limits: Pick<DrawLimits, "windowBufferSecs" | "minTimeLeftSecs" | "maxWindowSecs" | "longestLoanSecs">;
  windowEnd: bigint;
  now: bigint;
}): DrawDeadline {
  const { limits, windowEnd, now } = input;
  const latestWindowEnd = i64(now + limits.maxWindowSecs);
  if (latestWindowEnd === undefined) return refuse("WindowEndOutOfBounds");
  if (!(windowEnd > now && windowEnd <= latestWindowEnd))
    return refuse("WindowEndOutOfBounds", windowEnd <= now ? "window-ended" : undefined);
  const windowDeadline = i64(windowEnd - limits.windowBufferSecs);
  if (windowDeadline === undefined) return refuse("TooLittleTimeLeft");
  const left = i64(windowDeadline - now);
  if (left === undefined || left < limits.minTimeLeftSecs) return refuse("TooLittleTimeLeft");
  if (limits.longestLoanSecs === undefined) return { ok: true, deadline: windowDeadline };
  const loanEnd = i64(now + limits.longestLoanSecs);
  if (loanEnd === undefined) return refuse("WindowEndOutOfBounds");
  if (loanEnd < windowDeadline) return { ok: true, deadline: loanEnd };
  return { ok: true, deadline: windowDeadline };
}

/**
 * The size checks in the program's order: the smallest Draw, the share of the price, the largest single Loan, the cap on open
 * plus forfeited principal. Before a Quote is in hand the price may be unknown: the share is then not checked.
 */
export function drawSizeRefusal(input: {
  limits: Pick<DrawLimits, "maxDrawBps" | "minDraw" | "maxLoan" | "maxOutstanding">;
  totals: DrawTotals;
  principal: bigint;
  price: bigint | undefined;
}): DrawRefusal | null {
  const { limits, totals, principal, price } = input;
  if (principal < limits.minDraw) return refuse("BelowSmallestDraw");
  if (price !== undefined && principal > shareOf(price, limits.maxDrawBps)) return refuse("AboveShareLimit");
  if (principal > limits.maxLoan) return refuse("AboveLoanCap");
  const outstanding = totals.outstandingPrincipal + principal;
  if (outstanding > U64_MAX) return refuse("AboveTotalCap");
  const total = outstanding + totals.forfeitedUnpaid;
  if (total > U64_MAX || total > limits.maxOutstanding)
    return refuse("AboveTotalCap", outstanding <= limits.maxOutstanding ? "forfeited-principal" : undefined);
  return null;
}

/** Every check `plan_draw_at` makes, in its order, and the fee and Deadline it settles on. */
export function planDraw(input: DrawPlanInput): DrawPlan {
  const { limits, totals, request, quote, now } = input;
  if (!(quote.expiresAt > now)) return refuse("QuoteExpired");
  const deadline = drawDeadline({ limits, windowEnd: request.windowEnd, now });
  if (!deadline.ok) return deadline;
  if (deadline.deadline < request.minDeadline) return refuse("DeadlineBelowMin");
  const tooBig = drawSizeRefusal({ limits, totals, principal: request.principal, price: quote.price });
  if (tooBig) return tooBig;
  const fee = drawFee(request.principal, limits.feeBps);
  if (fee > U64_MAX) return refuse("AboveLoanCap");
  if (fee > request.maxFee) return refuse("FeeAboveMax");
  return { ok: true, fee, deadline: deadline.deadline };
}

/** The limit that sets the largest Draw: the Card's share of its price, the largest single Loan, the cap, or the Pool's funds. */
export type DrawBinding = "card" | "loan" | "total" | "pool";

export type DrawOfferInput = {
  price: bigint;
  limits: Pick<DrawLimits, "maxDrawBps" | "maxLoan">;
  /** What the Pool's token account holds, when read. */
  poolFunds?: bigint;
  /** Offered amounts are whole multiples of this; one base unit when left out. */
  step?: bigint;
} & (
  | { totals?: undefined }
  /** The Config's totals, when read: the cap then binds by what it leaves. */
  | { totals: DrawTotals; limits: Pick<DrawLimits, "maxOutstanding"> }
);

/**
 * The largest Draw a Player may be offered against a Card priced `price`, and the limit that sets it: every size check of the
 * plan holds at it and one more base unit fails one. A limit that was not read is left out; on a tie the Card's is named.
 */
export function largestDraw(input: DrawOfferInput): { max: bigint; binding: DrawBinding } {
  const { limits, totals, poolFunds } = input;
  let best: { max: bigint; binding: DrawBinding } = {
    max: shareOf(input.price, limits.maxDrawBps),
    binding: "card",
  };
  const consider = (max: bigint | undefined, binding: DrawBinding) => {
    if (max !== undefined && max < best.max) best = { max, binding };
  };
  consider(limits.maxLoan, "loan");
  if (totals) {
    const left = limits.maxOutstanding - totals.outstandingPrincipal - totals.forfeitedUnpaid;
    consider(left > 0n ? left : 0n, "total");
  }
  consider(poolFunds, "pool");
  const step = input.step ?? 1n;
  return { max: (best.max / step) * step, binding: best.binding };
}

/** The amounts a Player may be offered, from the smallest Draw to the largest; none when the largest is below the smallest. */
export function drawRange(input: DrawOfferInput & { limits: Pick<DrawLimits, "minDraw"> }): {
  range: { min: bigint; max: bigint } | undefined;
  binding: DrawBinding;
} {
  const { max, binding } = largestDraw(input);
  return { binding, range: max >= input.limits.minDraw ? { min: input.limits.minDraw, max } : undefined };
}
