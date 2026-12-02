import { describe, expect, it } from "vitest";
import { repayPlan } from "../src/lib/repayPlan";

// Ana owes 20.20 USDC on her Loan.
const owed = 20_200_000n;

describe("what Repay does (ticket 113)", () => {
  it("repays with USDC when the wallet holds the debt", () => {
    expect(repayPlan({ owed, balance: 20_200_000n, swaps: true })).toBe("usdc");
  });
  it("on mainnet, short of the debt, opens the sheet to pay the rest with a token", () => {
    expect(repayPlan({ owed, balance: 8_000_000n, swaps: true })).toBe("token");
  });
  it("on devnet, where USDC has no market, says how much USDC is missing as today", () => {
    expect(repayPlan({ owed, balance: 8_000_000n, swaps: false })).toBe("usdc");
  });
  it("repays with USDC while the balance is unread: the Repay reads it again and says what is missing", () => {
    expect(repayPlan({ owed, balance: undefined, swaps: true })).toBe("usdc");
  });
});
