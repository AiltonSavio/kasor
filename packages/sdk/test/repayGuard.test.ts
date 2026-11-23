import { describe, expect, it } from "vitest";
import { mayBuildAnother, type RepayAttempt } from "../scripts/repayGuard";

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
