import { describe, expect, it } from "vitest";
import { formatUsdc } from "../src/lib/money";
import { receiptBetResult } from "../src/lib/predict/words";

describe("the Result row of a bet on a receipt", () => {
  const result = (s: Parameters<typeof receiptBetResult>[0], simulated = false) =>
    receiptBetResult(s, formatUsdc, simulated);
  it("is its own row in each state", () => {
    expect(result({ kind: "open", contractsMicro: 1n })).toEqual({ value: "Still open" });
    expect(result({ kind: "unfilled" }).value).toBe("Still open");
    expect(result({ kind: "awaiting-result", contractsMicro: 1n }).value).toBe("Waiting for the result");
    expect(result({ kind: "won", payoutMicro: 32_040_000n, claim: "claim-needed" })).toEqual({
      value: "Won · $32.04",
      detail: "Ready to claim",
      tone: "profit",
    });
    expect(result({ kind: "won", payoutMicro: 32_040_000n, claim: "claimed" }).detail).toBe(
      "Paid to your wallet",
    );
    expect(result({ kind: "lost" })).toEqual({ value: "Lost", tone: "loss" });
    expect(result({ kind: "failed" }).value).toBe("Not placed");
  });
  it("a simulated bet never says its win was paid, claimed or not", () => {
    for (const claim of ["claim-needed", "waiting", "claimed"] as const) {
      expect(result({ kind: "won", payoutMicro: 10_830_000n, claim }, true)).toEqual({
        value: "Won $10.83 (practice)",
        tone: "profit",
      });
    }
  });
  it("no state turns an unknown result into a cost", () => {
    for (const s of [
      { kind: "open", contractsMicro: 1n },
      { kind: "awaiting-result", contractsMicro: 1n },
      { kind: "unfilled" },
    ] as const) {
      expect(JSON.stringify(result(s))).not.toMatch(/cost|fee|\$/);
    }
  });
});
