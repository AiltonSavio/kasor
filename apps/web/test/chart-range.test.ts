import { describe, expect, it } from "vitest";
import { chartRange } from "../src/lib/chartRange";

const usd = (n: number) => BigInt(Math.round(n * 1_000_000));
const path = (...prices: number[]) => prices.map(usd);

describe("the chart's range", () => {
  it("fits the price path and the entry with padding, so a move under 1% fills the chart", () => {
    const r = chartRange({
      prices: path(74.32, 74.4, 74.5),
      entry: usd(74.32),
      mark: usd(74.5),
      liquidation: usd(59.46),
      side: "long",
    });
    expect(r.lo).toBeLessThan(74.32);
    expect(r.hi).toBeGreaterThan(74.5);
    expect(r.hi - r.lo).toBeLessThan(1);
  });

  it("pins a far liquidation to the bottom edge for a long, with its distance", () => {
    const r = chartRange({
      prices: path(74.32, 74.5),
      entry: usd(74.32),
      mark: usd(74.5),
      liquidation: usd(59.46),
      side: "long",
    });
    expect(r.liquidation).toMatchObject({ pinned: "bottom", distancePct: 20, direction: "below" });
  });

  it("pins a far liquidation to the top edge for a short", () => {
    const r = chartRange({
      prices: path(74.32, 74.2),
      entry: usd(74.32),
      mark: usd(74.2),
      liquidation: usd(89.18),
      side: "short",
    });
    expect(r.liquidation).toMatchObject({ pinned: "top", direction: "above" });
    expect(r.liquidation.distancePct).toBe(20);
  });

  it("draws liquidation at its true height when it is inside the range", () => {
    const r = chartRange({
      prices: path(70, 62, 58),
      entry: usd(70),
      mark: usd(58),
      liquidation: usd(56),
      side: "long",
    });
    expect(r.liquidation.pinned).toBeUndefined();
    expect(r.lo).toBeLessThanOrEqual(56);
  });

  it("is a usable range for a flat path", () => {
    const r = chartRange({
      prices: path(70, 70, 70),
      entry: usd(70),
      mark: usd(70),
      liquidation: usd(56),
      side: "long",
    });
    expect(r.hi).toBeGreaterThan(r.lo);
    expect(r.lo).toBeLessThan(70);
    expect(r.hi).toBeGreaterThan(70);
  });

  it("always keeps the mark and the entry inside", () => {
    const r = chartRange({
      prices: path(70, 71),
      entry: usd(69.8),
      mark: usd(72.5),
      liquidation: usd(56),
      side: "long",
    });
    for (const p of [69.8, 72.5]) {
      expect(p).toBeGreaterThanOrEqual(r.lo);
      expect(p).toBeLessThanOrEqual(r.hi);
    }
  });
});
