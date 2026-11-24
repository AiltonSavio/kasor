import { describe, expect, it } from "vitest";
import { describeBet } from "../src/lib/predict/words";

describe("what the live Card says about a bet", () => {
  it("names every state without naming a venue or a mechanism", () => {
    const states = [
      describeBet({ kind: "placing" }, null),
      describeBet({ kind: "unfilled" }, null),
      describeBet({ kind: "partly-filled", contractsMicro: 1_000_000n }, 100_000n),
      describeBet({ kind: "failed" }, null),
      describeBet({ kind: "open", contractsMicro: 1_000_000n }, 4_600_000n),
      describeBet({ kind: "awaiting-result", contractsMicro: 1_000_000n }, 1_000_000n),
      describeBet({ kind: "won", payoutMicro: 9_000_000n, claim: "claim-needed" }, 4_000_000n),
      describeBet({ kind: "won", payoutMicro: 9_000_000n, claim: "waiting" }, 4_000_000n),
      describeBet({ kind: "won", payoutMicro: 9_000_000n, claim: "claimed" }, 4_000_000n),
      describeBet({ kind: "lost" }, -5_000_000n),
      describeBet({ kind: "cancelled" }, 0n),
    ];
    for (const s of states) {
      expect(`${s.label} ${s.line}`).not.toMatch(
        /jupiter|polymarket|kalshi|keeper|solana|simulated|custody|attestor|transaction/i,
      );
      expect(s.label.length).toBeGreaterThan(0);
      expect(s.line.length).toBeGreaterThan(0);
    }
  });

  it("an order that has not filled is shown as unfilled, with nothing yet at stake in the position", () => {
    const s = describeBet({ kind: "unfilled" }, null);
    expect(s.label).toBe("Waiting for the order to fill");
    expect(s.big).toBeUndefined();
  });

  it("an open bet shows profit or loss in the words of a position", () => {
    expect(describeBet({ kind: "open", contractsMicro: 1n }, 4_600_000n).big).toEqual({
      label: "Profit",
      text: "+$4.60",
      tone: "profit",
    });
    expect(describeBet({ kind: "open", contractsMicro: 1n }, -3_100_000n).big).toEqual({
      label: "Loss",
      text: "−$3.10",
      tone: "loss",
    });
    expect(describeBet({ kind: "open", contractsMicro: 1n }, 0n).big?.tone).toBe("neutral");
  });

  it("a win says what it paid and whether a claim is needed", () => {
    const needed = describeBet({ kind: "won", payoutMicro: 64_520_000n, claim: "claim-needed" }, 24_520_000n);
    expect(needed.label).toBe("You won");
    expect(needed.line).toMatch(/Claim/);
    expect(needed.big).toEqual({ label: "Profit", text: "+$24.52", tone: "profit" });
    expect(describeBet({ kind: "won", payoutMicro: 1n, claim: "claimed" }, 1n).line).toMatch(/paid/i);
    expect(describeBet({ kind: "won", payoutMicro: 1n, claim: "waiting" }, 1n).line).toMatch(/soon/i);
  });

  it("a loss says the stake is gone, and a cancelled market says it was returned", () => {
    expect(describeBet({ kind: "lost" }, -40_000_000n).big).toEqual({
      label: "Loss",
      text: "−$40.00",
      tone: "loss",
    });
    expect(describeBet({ kind: "cancelled" }, 0n).line).toMatch(/returned/i);
  });
});
