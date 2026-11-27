import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PredictionList } from "../src/components/PredictionPanel";
import { reclaimOutcome } from "../src/lib/live";
import { formatUsdc } from "../src/lib/money";
import { MIN_GAP_SECONDS } from "../src/lib/predict/rule";
import { gapSecondsFor, gapWords, SANDBOX_GAP_SECONDS } from "../src/lib/predict/switches";
import { receiptBetLine } from "../src/lib/predict/words";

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

describe("the receipt after repaying a Loan with a bet", () => {
  it("names the borrow fee only, never a trade cost", () => {
    const o = reclaimOutcome({ cardName: "Pikachu", pnl: 0n, fee: 200_000n, bet: true });
    expect(o.line).toBe("You keep Pikachu. The borrow fee was $0.20.");
    expect(o.line).not.toMatch(/trade/);
  });
  it("a bet's result never changes the line, whatever the Perps mark was", () => {
    expect(reclaimOutcome({ cardName: "P", pnl: -5_000_000n, fee: 200_000n, bet: true }).line).toBe(
      "You keep P. The borrow fee was $0.20.",
    );
  });
  it("the Perps receipt names the fee that was paid and never counts a simulated result as money", () => {
    const loss = reclaimOutcome({ cardName: "Brook", pnl: -2_000_000n, fee: 110_000n }).line;
    expect(loss).toContain("The borrow fee was $0.11.");
    expect(loss).toContain("simulated trade ended at −$2, which is not taken from your wallet");
    const gain = reclaimOutcome({ cardName: "Otter", pnl: 6_000_000n, fee: 300_000n }).line;
    expect(gain).toContain("simulated trade ended at +$6, which is not paid to your wallet");
    expect(gain).not.toMatch(/keep Otter and \$/);
  });
  it("the bet is its own line in each state", () => {
    const line = (s: Parameters<typeof receiptBetLine>[0]) => receiptBetLine(s, formatUsdc);
    expect(line({ kind: "open", contractsMicro: 1n })).toBe(
      "Your bet is still open. Its result is not in yet.",
    );
    expect(line({ kind: "unfilled" })).toContain("still open");
    expect(line({ kind: "awaiting-result", contractsMicro: 1n })).toBe("Your bet is waiting for the result.");
    expect(line({ kind: "won", payoutMicro: 32_040_000n, claim: "claim-needed" })).toBe(
      "Your bet won $32.04. Your winnings are ready to claim.",
    );
    expect(line({ kind: "won", payoutMicro: 32_040_000n, claim: "claimed" })).toBe(
      "Your bet won $32.04, paid to your wallet.",
    );
    expect(line({ kind: "lost" })).toBe("Your bet lost, so there is no payout.");
    expect(line({ kind: "failed" })).toBe("The bet was not placed.");
  });
  // Seeker run 2026-11-26: a simulated $10.83 win read "paid to your wallet" beside a real $5.90 Collect; the balance never moved.
  it("a simulated bet never says its win was paid or its loss was taken, claimed or not", () => {
    const sim = (s: Parameters<typeof receiptBetLine>[0]) => receiptBetLine(s, formatUsdc, true);
    for (const claim of ["claim-needed", "waiting", "claimed"] as const) {
      const text = sim({ kind: "won", payoutMicro: 10_830_000n, claim });
      expect(text).toBe("Your simulated bet won $10.83. It is not paid to your wallet.");
      expect(text).not.toMatch(/, paid to your wallet|winnings/);
    }
    expect(sim({ kind: "lost" })).toBe("Your simulated bet lost. Nothing was taken from your wallet.");
    expect(sim({ kind: "open", contractsMicro: 1n })).toBe(
      "Your bet is still open. Its result is not in yet.",
    );
  });
  it("no state turns an unknown result into a cost", () => {
    for (const s of [
      { kind: "open", contractsMicro: 1n },
      { kind: "awaiting-result", contractsMicro: 1n },
      { kind: "unfilled" },
    ] as const) {
      expect(receiptBetLine(s, formatUsdc)).not.toMatch(/cost|fee|\$/);
    }
  });
});
