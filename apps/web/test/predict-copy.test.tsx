import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PredictionList } from "../src/components/PredictionPanel";
import { formatUsdc } from "../src/lib/money";
import { MIN_GAP_SECONDS } from "../src/lib/predict/rule";
import { gapSecondsFor, gapWords, SANDBOX_GAP_SECONDS } from "../src/lib/predict/switches";
import { receiptBetResult } from "../src/lib/predict/words";

const empty = (gapSeconds: bigint) =>
  renderToStaticMarkup(
    <PredictionList
      state="ready"
      choices={[]}
      now={0n}
      onSelect={() => {}}
      onRetry={() => {}}
      onBackToPerps={() => {}}
      gapSeconds={gapSeconds}
    />,
  ).replace(/<!-- -->/g, "");

describe("the gap the Predictions tab names", () => {
  it("is the one the rule uses: 24 hours on mainnet, the sandbox's on devnet", () => {
    expect(gapSecondsFor("mainnet")).toBe(MIN_GAP_SECONDS);
    expect(gapSecondsFor("devnet")).toBe(SANDBOX_GAP_SECONDS);
  });
  it("in plain words", () => {
    expect(gapWords(24n * 3600n)).toBe("24 hours");
    expect(gapWords(3600n)).toBe("1 hour");
    expect(gapWords(120n)).toBe("2 minutes");
    expect(gapWords(60n)).toBe("1 minute");
    expect(gapWords(45n)).toBe("45 seconds");
  });
  it("the empty state says so in one sentence, names the real gap and offers Perps", () => {
    const sandbox = empty(gapSecondsFor("devnet"));
    expect(sandbox).toContain("No market closes early enough for this Card&#x27;s Deadline");
    expect(sandbox).toContain("at least 2 minutes before you repay by");
    expect(sandbox).not.toContain("a day");
    expect(sandbox).toContain("You can still borrow on Perps.");
    expect(sandbox).toContain("Back to Perps");
    expect(empty(gapSecondsFor("mainnet"))).toContain("at least 24 hours before you repay by");
  });
  it("the empty state does not say to choose an event", () => {
    expect(empty(120n)).not.toContain("Choose an event");
  });
});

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
  // Seeker run 2026-11-26: a simulated $10.83 win read "paid to your wallet" beside a real $5.90 Collect; the balance never moved.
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
