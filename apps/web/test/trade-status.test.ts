import { describe, expect, it } from "vitest";
import { tradeStatus } from "@/lib/tradeStatus";

describe("the status of a trade, in one line", () => {
  it("says a sent order is waiting for its fill", () => {
    expect(tradeStatus({ status: "requested" })).toEqual({
      state: "requested",
      text: "Order sent · not filled yet",
    });
  });
  it("says an open trade is open, with its fill price", () => {
    expect(tradeStatus({ status: "open", entryPrice: 66_630_000n })).toEqual({
      state: "open",
      text: "Open · filled at $66.63",
    });
  });
  it("says a closed trade is closed, with its close and fill prices", () => {
    expect(tradeStatus({ status: "closed", entryPrice: 70_770_000n, exitPrice: 71_000_000n })).toEqual({
      state: "closed",
      text: "Closed at $71 · filled at $70.77",
    });
  });
});
