import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CARD_TAIL_REASONS,
  cannotBorrowReason,
  PLAIN,
  plainAttestMessage,
  TAIL,
} from "../src/lib/attestMessages";

const refuse = (reason: string) => plainAttestMessage({ ok: false, kind: "refused", reason, message: "RAW" });

describe("why the Attestor refused, in a Player's words", () => {
  it("says the agreed sentence when Collector Crypt's allowance cannot cover the Card", () => {
    for (const reason of ["buyback-allowance-too-low", "buyback-allowance-unavailable"]) {
      expect(refuse(reason)).toMatch(
        /^Collector Crypt cannot buy this Card back through our route right now, so we cannot lend against it\./,
      );
      expect(cannotBorrowReason(reason)).toBe(true);
    }
  });

  it("keeps the server's own sentence for its request limit, which says how long to wait", () => {
    const limited = "Too many requests. Please wait 9 minutes and try again.";
    expect(
      plainAttestMessage({ ok: false, kind: "unavailable", reason: "rate-limited", message: limited }),
    ).toBe(limited);
  });

  it("says a wallet outside the test list is not in the group yet", () => {
    for (const reason of ["player-not-allowed"]) {
      expect(refuse(reason)).toMatch(/small test group.*not in it yet/);
      expect(cannotBorrowReason(reason)).toBe(true);
    }
  });

  it("says the pool is full and offers a smaller amount, which can still work", () => {
    for (const reason of ["above-total-cap", "above-total-cap-forfeited-principal"]) {
      expect(refuse(reason)).toMatch(/close to its limit.*smaller amount/);
      expect(cannotBorrowReason(reason)).toBe(false);
    }
  });

  it("says the pool has too little to lend and offers a smaller amount, which can still work", () => {
    expect(refuse("above-pool-funds")).toMatch(/does not have that much.*smaller amount/);
    expect(cannotBorrowReason("above-pool-funds")).toBe(false);
  });

  it("never uses the program's words", () => {
    for (const reason of [
      "buyback-allowance-too-low",
      "player-not-allowed",
      "above-total-cap-forfeited-principal",
      "treasury-not-set",
    ]) {
      expect(refuse(reason)).not.toMatch(/draw|reclaim|forfeit|attestor/i);
    }
  });
});

describe("every reason the Attestor can return has a sentence", () => {
  const source = readFileSync(new URL("../../service/src/attestor.ts", import.meta.url), "utf8");
  const unions = [...source.matchAll(/export type (?:Refusal|Unavailable)Reason =([\s\S]*?);/g)].map(
    (m) => m[1] ?? "",
  );
  const reasons = unions.flatMap((u) => [...u.matchAll(/"([a-z][a-z-]+)"/g)].map((m) => m[1] as string));
  const web = ["attestor-not-configured", "bad-request", "rate-limited"];

  it("reads the service's own list of reasons", () => {
    expect(reasons.length).toBeGreaterThan(15);
    expect(reasons).toContain("above-total-cap");
  });

  it("maps each one, so a new code cannot reach a Player as a raw string", () => {
    const missing = [...reasons, ...web].filter((r) => !(r in PLAIN));
    expect(missing).toEqual([]);
  });

  it("maps no code the service does not return", () => {
    const known = new Set([...reasons, ...web]);
    expect(Object.keys(PLAIN).filter((r) => !known.has(r))).toEqual([]);
  });

  it("a treasury that is not set says borrowing is not open yet", () => {
    expect(refuse("treasury-not-set")).toMatch(/^Borrowing is not open yet/);
  });
});

describe("what the Player still has depends on when the refusal came", () => {
  const beforeText = (reason: string) =>
    plainAttestMessage({ ok: false, kind: "refused", reason, message: "RAW" }, "beforeDeposit");
  const afterText = (reason: string) =>
    plainAttestMessage({ ok: false, kind: "refused", reason, message: "RAW" }, "afterDeposit");

  const AFTER_ONLY = new Set([
    "loan-not-found",
    "loan-already-drawn",
    "not-the-loans-player",
    "card-not-in-custody",
  ]);
  for (const reason of Object.keys(PLAIN).filter((r) => !AFTER_ONLY.has(r))) {
    it(`${reason}: before the Deposit nothing says to take the Card back`, () => {
      expect(beforeText(reason)).not.toMatch(/take (it|the Card) back|custody|Your Card is safe/i);
    });
  }

  for (const reason of CARD_TAIL_REASONS) {
    it(`${reason}: before the Deposit the Card is in the wallet (Keep and Sell), after it the Card is taken back`, () => {
      expect(beforeText(reason)).toMatch(/Keep and Sell still work\.$/);
      expect(afterText(reason)).toMatch(/you can take it back\.$/);
      expect(afterText(reason)).not.toMatch(/Keep and Sell/);
      expect(beforeText(reason).startsWith(PLAIN[reason] as string)).toBe(true);
    });
  }

  it("a reason with no tail reads the same at both moments", () => {
    for (const reason of Object.keys(PLAIN).filter((r) => !CARD_TAIL_REASONS.has(r))) {
      expect(beforeText(reason)).toBe(afterText(reason));
    }
  });

  it("keeps the two tails in one place", () => {
    expect(TAIL.beforeDeposit).toBe(" Keep and Sell still work.");
    expect(TAIL.afterDeposit).toBe(" Your Card is safe: you can take it back.");
  });
});

describe("a bet that cannot ride with its borrow (ticket 46)", () => {
  it("refuses that bet only: the Card can still borrow for a perp or another market, as the sentence says", () => {
    for (const reason of [
      "swap-unavailable",
      "swap-too-large",
      "swap-market-closed",
      "swap-market-invalid",
    ]) {
      expect(cannotBorrowReason(reason), reason).toBe(false);
      expect(
        plainAttestMessage({ ok: false, kind: "refused", reason, message: "" }, "afterDeposit"),
        reason,
      ).toMatch(/Your Card is safe: you can take it back\.$/);
    }
  });
});
