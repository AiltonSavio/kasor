import { describe, expect, it } from "vitest";
import { tradeStepLabels } from "@/lib/tradeSteps";

describe("the steps of a trade", () => {
  it("says an open trade is not closed yet, rather than reading Closed", () => {
    const labels = tradeStepLabels({ status: "open", entryPrice: 70_770_000n });
    expect(labels.map((l) => l.text)).toEqual(["Order sent", "Filled at $70.77", "Not closed yet"]);
    expect(labels.map((l) => l.done)).toEqual([true, true, false]);
  });
  it("says a sent order is not filled yet", () => {
    const labels = tradeStepLabels({ status: "requested" });
    expect(labels.map((l) => l.text)).toEqual(["Order sent", "Not filled yet", "Not closed yet"]);
  });
  it("reads Closed with its price once it is closed", () => {
    const labels = tradeStepLabels({ status: "closed", entryPrice: 70_770_000n, exitPrice: 71_000_000n });
    expect(labels.map((l) => l.text)).toEqual(["Order sent", "Filled at $70.77", "Closed at $71"]);
  });
});
