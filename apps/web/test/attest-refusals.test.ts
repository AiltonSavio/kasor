import { describe, expect, it } from "vitest";
import { cannotBorrowReason, plainAttestMessage } from "../src/lib/attestMessages";

const refuse = (reason: string) => plainAttestMessage({ ok: false, kind: "refused", reason, message: "RAW" });

describe("why the Attestor refused, in a Player's words", () => {
  it("says the agreed sentence when Collector Crypt's allowance cannot cover the Card", () => {
    for (const reason of ["buyback-allowance-too-low", "buyback-allowance-unavailable"]) {
      expect(refuse(reason)).toMatch(
        /^Collector Crypt cannot buy this Card back through our route right now, so we cannot lend against it\. Keep and Sell still work/,
      );
      expect(cannotBorrowReason(reason)).toBe(true);
    }
  });

  it("says a wallet outside the test list is not in the group yet", () => {
    for (const reason of ["wallet-not-allowed", "wallet-not-on-test-list", "not-on-allowlist"]) {
      expect(refuse(reason)).toMatch(/small test group.*not in it yet/);
      expect(cannotBorrowReason(reason)).toBe(true);
    }
  });

  it("says the pool is full and offers a smaller amount, which can still work", () => {
    for (const reason of ["above-total-cap", "above-forfeited-unpaid", "pool-full"]) {
      expect(refuse(reason)).toMatch(/close to its limit.*smaller amount/);
      expect(cannotBorrowReason(reason)).toBe(false);
    }
  });

  it("never uses the program's words", () => {
    for (const reason of ["buyback-allowance-too-low", "wallet-not-allowed", "above-forfeited-unpaid"]) {
      expect(refuse(reason)).not.toMatch(/draw|reclaim|forfeit|attestor/i);
    }
  });
});
