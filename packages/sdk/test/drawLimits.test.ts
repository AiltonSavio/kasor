import { describe, expect, it } from "vitest";
import { drawCeiling, openAllowance, totalAllowance } from "../src/drawLimits";

const USDC = 1_000_000n;
const totals = {
  outstandingPrincipal: 900n * USDC,
  forfeitedUnpaid: 40n * USDC,
  maxOutstanding: 1000n * USDC,
};

describe("what the Pool's cap leaves to lend", () => {
  it("is the cap minus open principal, and again minus forfeited principal not yet paid back", () => {
    expect(openAllowance(totals)).toBe(100n * USDC);
    expect(totalAllowance(totals)).toBe(60n * USDC);
  });
  it("is never below zero", () => {
    expect(totalAllowance({ ...totals, forfeitedUnpaid: 500n * USDC })).toBe(0n);
    expect(openAllowance({ ...totals, outstandingPrincipal: 2000n * USDC })).toBe(0n);
  });
});

describe("the most one Draw can be, and what binds it", () => {
  const base = { cardShare: 150n * USDC, maxLoan: 200n * USDC };

  it("is the Card's share when nothing else is lower", () => {
    expect(drawCeiling(base)).toEqual({ max: 150n * USDC, binding: "card" });
  });
  it("is the largest single Loan when the Card is worth more than that", () => {
    expect(drawCeiling({ ...base, cardShare: 300n * USDC })).toEqual({ max: 200n * USDC, binding: "loan" });
  });
  it("is what the Pool's total cap leaves when that is lower", () => {
    expect(drawCeiling({ ...base, totals })).toEqual({ max: 60n * USDC, binding: "total" });
  });
  it("is the Pool's funds when they are the lowest", () => {
    expect(drawCeiling({ ...base, totals, poolFunds: 25n * USDC })).toEqual({
      max: 25n * USDC,
      binding: "pool",
    });
  });
  it("names the Card when another limit only ties with it", () => {
    expect(drawCeiling({ ...base, poolFunds: 150n * USDC })).toEqual({ max: 150n * USDC, binding: "card" });
  });
  it("ignores a total or a Pool balance that was not read", () => {
    expect(drawCeiling({ ...base, totals: undefined, poolFunds: undefined }).binding).toBe("card");
  });
});
