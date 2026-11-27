import { describe, expect, it } from "vitest";
import { valueBar } from "../src/lib/ownedBars";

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
