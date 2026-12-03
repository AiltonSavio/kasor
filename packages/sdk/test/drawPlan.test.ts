import { describe, expect, it } from "vitest";
import { type DrawPlanInput, drawRange, largestDraw, planDraw } from "../src/drawPlan";
import { type CaseObject, readCases } from "./cases";

const big = (o: CaseObject, key: string) => o[key] as bigint;

function planInput(given: CaseObject): DrawPlanInput {
  const limits = given.limits as CaseObject;
  const totals = given.totals as CaseObject;
  const request = given.request as CaseObject;
  const quote = given.quote as CaseObject;
  return {
    limits: {
      maxDrawBps: Number(big(limits, "maxDrawBps")),
      feeBps: Number(big(limits, "feeBps")),
      minDraw: big(limits, "minDraw"),
      maxLoan: big(limits, "maxLoan"),
      maxOutstanding: big(limits, "maxOutstanding"),
      windowBufferSecs: big(limits, "windowBufferSecs"),
      minTimeLeftSecs: big(limits, "minTimeLeftSecs"),
      maxWindowSecs: big(limits, "maxWindowSecs"),
      longestLoanSecs: (limits.longestLoanSecs as bigint | null) ?? undefined,
    },
    totals: {
      outstandingPrincipal: big(totals, "outstandingPrincipal"),
      forfeitedUnpaid: big(totals, "forfeitedUnpaid"),
    },
    request: {
      principal: big(request, "principal"),
      windowEnd: big(request, "windowEnd"),
      minDeadline: big(request, "minDeadline"),
      maxFee: big(request, "maxFee"),
    },
    quote: { price: big(quote, "price"), expiresAt: big(quote, "expiresAt") },
    now: big(given, "now"),
  };
}

const cases = readCases("draw_plan");

describe("the Draw plan agrees with engine::plan_draw_at on every shared case", () => {
  it.each(cases.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    const plan = planDraw(planInput(c.given));
    const expected = c.expect;
    if ("error" in expected) {
      expect(plan).toEqual({
        ok: false,
        error: expected.error,
        ...(expected.cause === undefined ? {} : { cause: expected.cause }),
      });
    } else {
      expect(plan).toEqual({ ok: true, fee: expected.fee, deadline: expected.deadline });
    }
  });
});

describe("the largest Draw offered is the largest that plans", () => {
  const largest = cases.filter((c) => c.largest !== undefined);
  it.each(largest.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    const { limits, totals, request, quote } = planInput(c.given);
    expect(largestDraw({ price: quote.price, limits, totals })).toEqual({
      max: request.principal,
      binding: c.largest,
    });
  });
  it("covers each limit the Config sets", () => {
    expect(new Set(largest.map((c) => c.largest))).toEqual(new Set(["card", "loan", "total"]));
  });
});

const USDC = 1_000_000n;
const CENT = 10_000n;
const limits = { maxDrawBps: 7500, maxLoan: 200n * USDC, maxOutstanding: 1000n * USDC, minDraw: 10n * USDC };
const totals = { outstandingPrincipal: 900n * USDC, forfeitedUnpaid: 40n * USDC };

describe("the largest Draw and the limit that sets it", () => {
  it("is the Card's share, rounded down, when nothing else is lower", () => {
    expect(largestDraw({ price: 73_950_001n, limits })).toEqual({ max: 55_462_500n, binding: "card" });
  });
  it("is the largest single Loan when the Card is worth more", () => {
    expect(largestDraw({ price: 400n * USDC, limits })).toEqual({ max: 200n * USDC, binding: "loan" });
  });
  it("is what the cap leaves once forfeited principal counts, and never below zero", () => {
    expect(largestDraw({ price: 200n * USDC, limits, totals })).toEqual({
      max: 60n * USDC,
      binding: "total",
    });
    expect(
      largestDraw({ price: 200n * USDC, limits, totals: { ...totals, forfeitedUnpaid: 500n * USDC } }),
    ).toEqual({ max: 0n, binding: "total" });
  });
  it("is what the Pool holds when that is lowest, and names the Card on a tie", () => {
    expect(largestDraw({ price: 200n * USDC, limits, totals, poolFunds: 25n * USDC })).toEqual({
      max: 25n * USDC,
      binding: "pool",
    });
    expect(largestDraw({ price: 200n * USDC, limits, poolFunds: 150n * USDC })).toEqual({
      max: 150n * USDC,
      binding: "card",
    });
  });
  it("is a whole number of steps, rounded down", () => {
    expect(largestDraw({ price: 73_950_000n, limits, step: CENT })).toEqual({
      max: 55_460_000n,
      binding: "card",
    });
  });
});

describe("the range offered", () => {
  it("runs from the smallest Draw to the largest", () => {
    expect(drawRange({ price: 73_950_000n, limits, step: CENT })).toEqual({
      range: { min: 10n * USDC, max: 55_460_000n },
      binding: "card",
    });
  });
  it("is none when the largest is below the smallest Draw", () => {
    expect(drawRange({ price: 13_000_000n, limits, step: CENT })).toEqual({
      range: undefined,
      binding: "card",
    });
    expect(drawRange({ price: 200n * USDC, limits, poolFunds: 4n * USDC })).toEqual({
      range: undefined,
      binding: "pool",
    });
  });
});
