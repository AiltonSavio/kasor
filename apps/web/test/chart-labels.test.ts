import { describe, expect, it } from "vitest";
import { labelPlaces } from "@/lib/chartLabels";

describe("chart label places", () => {
  it("keeps every label on its own line when the lines are far apart", () => {
    expect(labelPlaces([0.5, 0.7, 0.95])).toEqual([
      { side: "above", lift: 0 },
      { side: "above", lift: 0 },
      { side: "above", lift: 0 },
    ]);
  });
  it("lifts the upper of two close lines' labels onto the other's, so Mark and Entry do not overlap", () => {
    // Mark at 60 %, Entry at 62 %, Liquidation at the bottom: 3 px apart on a 150 px chart
    const [mark, entry, liq] = labelPlaces([0.6, 0.62, 1]);
    expect(liq).toEqual({ side: "above", lift: 0 });
    expect(entry).toEqual({ side: "above", lift: 0 });
    expect(mark?.lift).toBeGreaterThanOrEqual(14);
  });
  it("lifts a label clear of a label under it, whatever order the lines come in", () => {
    const [a, b] = labelPlaces([0.62, 0.6]);
    expect(a).toEqual({ side: "above", lift: 0 });
    expect(b?.lift).toBeGreaterThanOrEqual(14);
  });
  it("puts a label under a line too near the top to hold it above", () => {
    expect(labelPlaces([0.05, 0.5, 0.9])[0]).toEqual({ side: "below", lift: 0 });
  });
});
