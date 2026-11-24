import { describe, expect, it } from "vitest";
import { mayBuildAnother, parseUsdc, type RepayAttempt, totalMatches } from "../scripts/repayGuard";

const attempt: RepayAttempt = { signature: "sig", amount: "30000000", lastValidBlockHeight: "1000" };

describe("a second repayment after a lost response", () => {
  it("is allowed when nothing was sent before", () => {
    expect(mayBuildAnother(undefined, "unknown", 5n)).toEqual({ ok: true });
  });

  it("is refused while the first may still land", () => {
    const decision = mayBuildAnother(attempt, "unknown", 1_000n);
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.reason).toContain("not resolved");
  });

  it("is allowed once the first is confirmed, failed, or can never land", () => {
    expect(mayBuildAnother(attempt, "confirmed", 10n)).toEqual({ ok: true });
    expect(mayBuildAnother(attempt, "failed", 10n)).toEqual({ ok: true });
    expect(mayBuildAnother(attempt, "unknown", 1_001n)).toEqual({ ok: true });
  });
});

describe("the amounts the script takes", () => {
  it("parses whole and fraction to an integer with no floating point", () => {
    expect(parseUsdc("30", "X")).toBe(30_000_000n);
    expect(parseUsdc("30.25", "X")).toBe(30_250_000n);
    expect(parseUsdc("0.000001", "X")).toBe(1n);
    expect(parseUsdc("9007199254.740993", "X")).toBe(9_007_199_254_740_993n);
  });

  it("refuses anything else", () => {
    for (const bad of [undefined, "", "-1", "1.2345678", "1e6", " 1", "abc"]) {
      expect(() => parseUsdc(bad, "X")).toThrow(/X is required/);
    }
  });

  it("refuses a rerun after the total fell", () => {
    expect(totalMatches(100_000_000n, 100_000_000n)).toEqual({ ok: true });
    const lowered = totalMatches(100_000_000n, 70_000_000n);
    expect(lowered.ok).toBe(false);
    if (!lowered.ok) expect(lowered.reason).toContain("earlier repayment may have landed");
  });
});
