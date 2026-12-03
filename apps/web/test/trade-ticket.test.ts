import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  amountAtStep,
  chipActive,
  chipBelowMinimum,
  clampAmount,
  formatAmount,
  parseAmount,
  quickAmount,
  sliderSteps,
  stepOfAmount,
} from "../src/lib/amount";
import { drawLimit } from "../src/lib/borrow";
import { changeText, parseStats, type Stats, statsChange } from "../src/lib/marketStats";
import { formatUsdc } from "../src/lib/money";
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

describe("the amount slider", () => {
  const range = { min: 5_000_000n, max: 169_500_000n };

  it("has one position per cent on a narrow range and at most a thousand on a wide one", () => {
    expect(sliderSteps(range)).toBe(1000);
    expect(sliderSteps({ min: 5_000_000n, max: 5_250_000n })).toBe(25);
    expect(sliderSteps({ min: 5_000_000n, max: 5_000_000n })).toBe(1);
  });

  it("starts at the smallest Loan and ends at the most, whatever the step", () => {
    expect(amountAtStep(range, 0)).toBe(range.min);
    expect(amountAtStep(range, 1000)).toBe(range.max);
    expect(amountAtStep(range, -5)).toBe(range.min);
    expect(amountAtStep(range, 5000)).toBe(range.max);
  });

  it("gives whole cents inside the range at every position", () => {
    for (let step = 0; step <= 1000; step += 37) {
      const amount = amountAtStep(range, step);
      expect(amount % 10_000n).toBe(0n);
      expect(amount >= range.min && amount <= range.max).toBe(true);
    }
  });

  it("moves back to the position it came from", () => {
    for (const step of [0, 1, 250, 500, 999, 1000]) {
      expect(stepOfAmount(range, amountAtStep(range, step))).toBe(step);
    }
  });

  it("puts an amount outside the range at the nearest end", () => {
    expect(stepOfAmount(range, 1_000_000n)).toBe(0);
    expect(stepOfAmount(range, 999_000_000n)).toBe(1000);
  });
});

describe("the quick-pick chips at the smallest Loan", () => {
  // A $21 Card: the most to borrow is $15.75 and the smallest Loan is $10.
  const range = { min: 10_000_000n, max: 15_750_000n };

  it("both round up to the smallest Loan when pressed", () => {
    expect(quickAmount(range, 0.25)).toBe(10_000_000n);
    expect(quickAmount(range, 0.5)).toBe(10_000_000n);
  });

  it("neither shows as active at the smallest Loan, because the amount is not what its label says", () => {
    expect(chipActive(range, 10_000_000n, 0.25)).toBe(false);
    expect(chipActive(range, 10_000_000n, 0.5)).toBe(false);
    expect(chipActive(range, 10_000_000n, 1)).toBe(false);
  });

  it("Max is active at the most", () => {
    expect(chipActive(range, 15_750_000n, 1)).toBe(true);
  });

  it("a chip is active when the amount equals its own share and that share is a real Loan", () => {
    const wide = { min: 10_000_000n, max: 169_500_000n };
    expect(chipActive(wide, 42_370_000n, 0.25)).toBe(true);
    expect(chipActive(wide, 84_750_000n, 0.5)).toBe(true);
    expect(chipActive(wide, 84_760_000n, 0.5)).toBe(false);
    expect(chipActive(wide, undefined, 0.5)).toBe(false);
  });

  it("only the chip whose share the amount equals is active", () => {
    const wide = { min: 10_000_000n, max: 169_500_000n };
    const active = [0.25, 0.5, 1].filter((share) => chipActive(wide, 84_750_000n, share));
    expect(active).toEqual([0.5]);
  });
});

describe("a chip below the smallest Loan is disabled, with the minimum shown, not silently snapped", () => {
  const small = { min: 10_000_000n, max: 15_750_000n };
  const wide = { min: 10_000_000n, max: 169_500_000n };

  it("25% and 50% of a $15.75 limit are below the $10 minimum; Max never is", () => {
    expect(chipBelowMinimum(small, 0.25)).toBe(true);
    expect(chipBelowMinimum(small, 0.5)).toBe(true);
    expect(chipBelowMinimum(small, 1)).toBe(false);
  });

  it("a chip whose share reaches the minimum stays usable", () => {
    expect(chipBelowMinimum(wide, 0.25)).toBe(false);
    expect(chipBelowMinimum({ min: 10_000_000n, max: 20_000_000n }, 0.5)).toBe(false);
    expect(chipBelowMinimum({ min: 10_000_000n, max: 19_990_000n }, 0.5)).toBe(true);
  });
});

describe("one maximum for the slider, the chips and the typed amount", () => {
  const limits = {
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

  it("offers whole cents only: a Card worth $15.30 borrows up to $11.47, not $11.475", () => {
    expect(drawLimit(15_300_000n, limits).range?.max).toBe(11_470_000n);
  });

  it("types the slider's top and the Max chip as the amount the sentence names, never a cent over", () => {
    for (let buyback = 13_400_000n; buyback < 400_000_000n; buyback += 137_311n) {
      const range = drawLimit(buyback, limits).range;
      if (!range) continue;
      const named = formatUsdc(range.max).replace("$", "");
      const top = formatAmount(amountAtStep(range, sliderSteps(range)));
      const chip = formatAmount(quickAmount(range, 1));
      expect(top, `slider top, Card ${buyback}`).toBe(named);
      expect(chip, `Max chip, Card ${buyback}`).toBe(named);
      expect(parseAmount(top)).toBeLessThanOrEqual(range.max);
      expect(stepOfAmount(range, parseAmount(chip) ?? 0n)).toBe(sliderSteps(range));
    }
  });
});
