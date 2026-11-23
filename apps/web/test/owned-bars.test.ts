import { describe, expect, it } from "vitest";
import { valueBar, windowFraction } from "../src/lib/ownedBars";

describe("the bar of insured value, Buyback Price and Borrow up to", () => {
  it("scales all three to the insured value", () => {
    const bar = valueBar({ insured: 266, buyback: 226, borrowUpTo: 169.5 });
    expect(bar.borrow).toBeCloseTo(169.5 / 266, 6);
    expect(bar.buyback).toBeCloseTo(226 / 266, 6);
    expect(bar.insured).toBe(1);
  });
  it("never lets a part pass the whole", () => {
    expect(valueBar({ insured: 100, buyback: 120, borrowUpTo: 130 })).toEqual({
      borrow: 1,
      buyback: 1,
      insured: 1,
    });
  });
  it("is empty when the insured value is not known", () => {
    expect(valueBar({ insured: 0, buyback: 5, borrowUpTo: 4 })).toEqual({
      borrow: 0,
      buyback: 0,
      insured: 0,
    });
  });
});

describe("how much of the Buyback Window has gone", () => {
  const length = 30 * 86_400_000;
  const end = new Date("2026-12-23T00:00:00Z");
  it("is the share between the start and now", () => {
    expect(windowFraction(end, new Date("2026-12-08T00:00:00Z"), length)).toBeCloseTo(0.5, 6);
  });
  it("is 0 at the start and 1 at or after the end", () => {
    expect(windowFraction(end, new Date("2026-11-23T00:00:00Z"), length)).toBe(0);
    expect(windowFraction(end, new Date("2027-01-01T00:00:00Z"), length)).toBe(1);
  });
  it("is unknown without an end", () => {
    expect(windowFraction(undefined, new Date(), length)).toBeUndefined();
  });
});
