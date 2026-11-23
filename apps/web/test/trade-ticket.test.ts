import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { clampAmount, parseAmount, quickAmount } from "../src/lib/amount";
import { changeText, parseStats, type Stats, statsChange } from "../src/lib/marketStats";
import { RANGE_SECONDS, rangeStart } from "../src/lib/priceHistory";

const stats = JSON.parse(
  readFileSync(new URL("./fixtures/coinbase-sol-stats.json", import.meta.url), "utf8"),
);

describe("24-hour change from Coinbase's stats (real response)", () => {
  const s = parseStats(stats) as Stats;
  it("reads the 24h open and the last price in USD micro-units", () => {
    expect(s).toEqual({ open: 70_190_000n, last: 73_370_000n });
  });
  it("is last over open minus one, as a fraction", () => {
    expect(statsChange(s)).toBeCloseTo(73.37 / 70.19 - 1, 6);
  });
  it("reads as a signed percent with one decimal: +4.5%", () => {
    expect(changeText(statsChange(s))).toBe("+4.5%");
    expect(changeText(-0.0042)).toBe("−0.4%");
    expect(changeText(0)).toBe("0.0%");
    expect(changeText(undefined)).toBe("");
  });
  it("is nothing for a body that is not stats", () => {
    expect(parseStats({ message: "rate limit" })).toBeUndefined();
    expect(parseStats({ open: "0", last: "5" })).toBeUndefined();
  });
});

describe("the amount to borrow", () => {
  const range = { min: 10_000_000n, max: 169_500_000n };
  it("parses what is typed: dollars with up to two decimals", () => {
    expect(parseAmount("100")).toBe(100_000_000n);
    expect(parseAmount("12.5")).toBe(12_500_000n);
    expect(parseAmount("$1,234.56")).toBe(1_234_560_000n);
    expect(parseAmount(".5")).toBe(500_000n);
  });
  it("refuses what is not an amount", () => {
    expect(parseAmount("")).toBeUndefined();
    expect(parseAmount("abc")).toBeUndefined();
    expect(parseAmount("1.234")).toBeUndefined();
    expect(parseAmount("-5")).toBeUndefined();
  });
  it("keeps an amount inside what the Loan allows", () => {
    expect(clampAmount(5_000_000n, range)).toBe(10_000_000n);
    expect(clampAmount(500_000_000n, range)).toBe(169_500_000n);
    expect(clampAmount(50_000_000n, range)).toBe(50_000_000n);
  });
  it("quick picks are a share of the most allowed, rounded down to the cent, never below the smallest", () => {
    expect(quickAmount(range, 0.25)).toBe(42_370_000n);
    expect(quickAmount(range, 0.5)).toBe(84_750_000n);
    expect(quickAmount(range, 1)).toBe(169_500_000n);
    expect(quickAmount({ min: 10_000_000n, max: 12_000_000n }, 0.25)).toBe(10_000_000n);
  });
});

describe("the chart's ranges", () => {
  it("are an hour, a day and a week back from now", () => {
    expect(RANGE_SECONDS["1H"]).toBe(3600);
    expect(RANGE_SECONDS["1D"]).toBe(86_400);
    expect(RANGE_SECONDS["1W"]).toBe(604_800);
    expect(rangeStart("1D", 1_000_000)).toBe(1_000_000 - 86_400);
  });
});
