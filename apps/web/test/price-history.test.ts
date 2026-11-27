import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { chooseGranularity, parseCandles, pnlSeries } from "../src/lib/priceHistory";
import { openSimulatedTrade } from "../src/lib/trade";

const real = JSON.parse(
  readFileSync(new URL("./fixtures/coinbase-sol-candles-60.json", import.meta.url), "utf8"),
);

describe("SOL candles from Coinbase (real response)", () => {
  const candles = parseCandles(real);
  it("reads time and close, oldest first", () => {
    expect(candles.length).toBeGreaterThan(10);
    const times = candles.map((c) => c.time);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(candles[0]?.close).toBeGreaterThan(1_000_000n);
  });
  it("ignores a body that is not a list of candles", () => {
    expect(parseCandles({ message: "rate limit" })).toEqual([]);
    expect(parseCandles([[1, 2]])).toEqual([]);
  });
});

describe("how fine the candles are", () => {
  it("takes the finest size that keeps a span within 300 candles", () => {
    expect(chooseGranularity(15 * 60)).toBe(60);
    expect(chooseGranularity(5 * 3600)).toBe(60);
    expect(chooseGranularity(24 * 3600)).toBe(300);
    expect(chooseGranularity(72 * 3600)).toBe(900);
    expect(chooseGranularity(30 * 86_400)).toBe(21_600);
    expect(chooseGranularity(300 * 86_400)).toBe(86_400);
  });
});

describe("the position's profit and loss since entry", () => {
  const trade = openSimulatedTrade({
    card: "c",
    loanNumber: 7n,
    market: "SOL",
    side: "long",
    leverage: 5,
    collateral: 84_000_000n,
    entryPrice: 70_000_000n,
    now: 1000_000,
  });
  it("marks each close against the entry", () => {
    const series = pnlSeries(trade, [
      { time: 1000, close: 70_000_000n },
      { time: 1060, close: 71_400_000n },
      { time: 1120, close: 68_600_000n },
    ]);
    expect(series.map((p) => p.pnl)).toEqual([0n, 8_400_000n, -8_400_000n]);
  });
  it("a short gains when the price falls", () => {
    const short = { ...trade, side: "short" as const };
    expect(pnlSeries(short, [{ time: 1, close: 68_600_000n }])[0]?.pnl).toBe(8_400_000n);
  });
});

describe("the chart's points", () => {
  it("starts at the entry, keeps closes between entry and now, and ends at the mark", async () => {
    const { chartPoints } = await import("../src/lib/priceHistory");
    const points = chartPoints(
      [
        { time: 90, close: 1n },
        { time: 130, close: 71_000_000n },
        { time: 190, close: 72_000_000n },
        { time: 300, close: 9n },
      ],
      { time: 100, price: 70_000_000n },
      { time: 250, price: 72_500_000n },
    );
    expect(points.map((p) => p.time)).toEqual([100, 130, 190, 250]);
  });
  it("still draws a position opened a moment ago", async () => {
    const { chartPoints } = await import("../src/lib/priceHistory");
    expect(chartPoints([], { time: 100, price: 70n }, { time: 130, price: 71n })).toHaveLength(2);
  });
});
