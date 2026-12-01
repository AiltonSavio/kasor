// Ticket 68: a Phoenix order that was refused after the Loan paid out can be tried again from the wait, as a bet can.
import { describe, expect, it } from "vitest";
import { waitActions } from "../src/lib/wait";

const failedAfterLoan = { phase: "failed", step: "place", borrowed: true, message: "x" } as const;

describe("waitActions after a Loan paid out without its trade", () => {
  it("offers the trade again, Repay and Not now", () => {
    expect(waitActions(failedAfterLoan, { betRetry: false, tradeRetry: true, canContinue: false })).toEqual([
      "retry-trade",
      "repay",
      "not-now",
    ]);
  });

  it("offers Repay, Give up and Not now when there is nothing to try again", () => {
    expect(waitActions(failedAfterLoan, { betRetry: false, tradeRetry: false, canContinue: false })).toEqual([
      "repay",
      "give-up",
      "not-now",
    ]);
  });
});
