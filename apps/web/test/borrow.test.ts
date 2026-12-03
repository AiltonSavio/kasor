import { describe, expect, it } from "vitest";
import {
  drawLimit,
  formatTimeLeft,
  type Limits,
  positionSize,
  SPEC_LIMITS,
  summarise,
} from "../src/lib/borrow";
import { formatUsdc } from "../src/lib/money";

/** The limits read from the devnet Config on 2026-11-22 (`fetchMaybeConfig`, PDA HWHWmyw9...). */
const DEVNET: Limits = {
  maxDrawBps: 7500,
  feeBps: 100,
  minDraw: 10_000_000n,
  maxLoan: 200_000_000n,
  maxOutstanding: 1_000_000_000n,
  windowBufferSecs: 14_400n,
  minTimeLeftSecs: 7_200n,
  maxWindowSecs: 2_678_400n,
  longestLoanSecs: 900n,
};

describe("the walk-through (Ana, $51 Card, $30 Draw, 5x)", () => {
  const now = 1_795_000_000n;
  const windowEnd = now + 72n * 3600n;
  const s = summarise({
    principal: 30_000_000n,
    buyback: 51_000_000n,
    leverage: 5,
    now,
    windowEnd,
    limits: SPEC_LIMITS,
  });

  it("matches the spec's numbers", () => {
    expect(formatUsdc(drawLimit(51_000_000n, SPEC_LIMITS).range?.max ?? 0n)).toBe("$38.25");
    expect(formatUsdc(s.fee)).toBe("$0.30");
    expect(formatUsdc(s.owed)).toBe("$30.30");
    expect(formatUsdc(s.position)).toBe("$150");
    expect(formatUsdc(s.receiveIfLetGo)).toBe("$20.70");
  });

  it("puts the Deadline four hours before the end of the window on mainnet limits", () => {
    expect(s.deadline).toEqual({ ok: true, deadline: windowEnd - 4n * 3600n });
  });
});

describe("the range offered, to the cent", () => {
  it("is 10 USDC up to 75% of the Buyback Price, rounded down to the cent", () => {
    expect(drawLimit(73_950_000n, DEVNET).range).toEqual({ min: 10_000_000n, max: 55_460_000n });
  });
  it("is capped by the largest single Loan", () => {
    expect(drawLimit(400_000_000n, DEVNET).range?.max).toBe(200_000_000n);
  });
  it("is undefined when 75% of the price is under the smallest Draw", () => {
    expect(drawLimit(13_000_000n, DEVNET).range).toBeUndefined();
    expect(drawLimit(13_400_000n, DEVNET).range?.max).toBe(10_050_000n);
  });
});

describe("positionSize and formatTimeLeft", () => {
  it("multiplies principal by leverage", () => {
    expect(positionSize(30_000_000n, 5)).toBe(150_000_000n);
  });
  it("formats time left", () => {
    expect(formatTimeLeft(2n * 86_400n + 21n * 3600n + 14n * 60n)).toBe("2d 21h left");
    expect(formatTimeLeft(3n * 3600n + 180n)).toBe("3h 03m left");
    expect(formatTimeLeft(840n)).toBe("14m left");
    expect(formatTimeLeft(0n)).toBe("Passed");
  });
});

describe("drawLimit: the range and the limit that sets its top", () => {
  const USDC = 1_000_000n;
  const totals = { outstandingPrincipal: 940n * USDC, forfeitedUnpaid: 0n };

  it("is the Card's own limit when no other is lower", () => {
    const l = drawLimit(70n * USDC, { ...DEVNET, totals, poolFunds: 500n * USDC });
    expect(l.binding).toBe("card");
    expect(l.range?.max).toBe(52_500_000n);
  });
  it("is the largest single Loan for a Card worth more than that", () => {
    const l = drawLimit(400n * USDC, DEVNET);
    expect(l).toMatchObject({ binding: "loan", range: { max: 200n * USDC } });
  });
  it("is what the Pool's total cap leaves: $1,000 cap, $940 open, so $60 for a Card whose share is $150", () => {
    const l = drawLimit(200n * USDC, { ...DEVNET, totals });
    expect(l).toMatchObject({ binding: "total", range: { max: 60n * USDC } });
  });
  it("counts forfeited principal not yet paid back against the cap, as the Attestor does", () => {
    const l = drawLimit(200n * USDC, { ...DEVNET, totals: { ...totals, forfeitedUnpaid: 20n * USDC } });
    expect(l).toMatchObject({ binding: "total", range: { max: 40n * USDC } });
  });
  it("is what the Pool holds, to the cent below it: $25.559 in the Pool lends $25.55", () => {
    const l = drawLimit(200n * USDC, { ...DEVNET, totals, poolFunds: 25_559_000n });
    expect(l).toMatchObject({ binding: "pool", range: { max: 25_550_000n } });
  });
  it("has no range, and says which limit, when the Pool or the cap leaves less than the smallest Draw", () => {
    expect(drawLimit(200n * USDC, { ...DEVNET, poolFunds: 4n * USDC })).toEqual({
      binding: "pool",
      range: undefined,
    });
    expect(
      drawLimit(200n * USDC, { ...DEVNET, totals: { ...totals, outstandingPrincipal: 995n * USDC } }),
    ).toEqual({ binding: "total", range: undefined });
  });
  it("leaves a Card that is simply too small as the Card's", () => {
    expect(drawLimit(13_000_000n, DEVNET)).toEqual({ binding: "card", range: undefined });
  });
});
