// Ticket 46: where a bet's payout lives, and which bets a wallet lists.
import { describe, expect, it, vi } from "vitest";
import { loanStillOpen, positionsFor, remember } from "../src/lib/pm/position";

const ref = { card: "card", loanNumber: 231n };
const bet = { market: "M", side: "yes" as const, title: "t", owner: "ana" };

describe("whether a bet's Loan is still open, for its own page", () => {
  it("is open only while that Loan number is drawn: its winnings are then taken with the Repay, on the Card", () => {
    expect(loanStillOpen({ state: "drawn", loanNumber: 231n }, ref)).toBe(true);
    expect(loanStillOpen({ state: "drawn", loanNumber: 232n }, ref)).toBe(false);
    expect(loanStillOpen({ state: "deposited", loanNumber: 231n }, ref)).toBe(false);
    expect(loanStillOpen(null, ref)).toBe(false);
  });
});

describe("the positions a wallet lists", () => {
  it("leave out a bet still being checked: it may never have landed", () => {
    const map = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => map.set(k, v),
      key: (i: number) => [...map.keys()][i] ?? null,
      get length() {
        return map.size;
      },
    });
    try {
      remember(
        { card: "A", loanNumber: 1n },
        { ...bet, pending: { signature: "S1", lastValidBlockHeight: "9" } },
      );
      remember({ card: "B", loanNumber: 2n }, { ...bet, signature: "S2" });
      expect(positionsFor("ana").map((r) => r.ref.card)).toEqual(["B"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("are saved or report that they could not be", () => {
    vi.stubGlobal("localStorage", {
      setItem: () => {
        throw new DOMException("full", "QuotaExceededError");
      },
    });
    try {
      expect(remember(ref, bet)).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("two tabs signing a borrow and bet for the same deposited Card", () => {
  const withStore = (run: () => void) => {
    const map = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => map.set(k, v),
      removeItem: (k: string) => map.delete(k),
    });
    try {
      run();
    } finally {
      vi.unstubAllGlobals();
    }
  };
  const a = { signature: "ANA-YES", lastValidBlockHeight: "100" };
  const b = { signature: "ANA-NO", lastValidBlockHeight: "101" };

  it("keeps the first signed attempt; the second is busy and is not sent while the first is unresolved", async () => {
    const { keepAttempt, remembered } = await import("../src/lib/pm/position");
    withStore(() => {
      expect(keepAttempt(ref, bet, a)).toBe("kept");
      expect(keepAttempt(ref, { ...bet, side: "no" }, b)).toBe("busy");
      expect(remembered(ref)?.pending).toEqual(a);
      // the same attempt kept again is still its own
      expect(keepAttempt(ref, bet, a)).toBe("kept");
    });
  });

  it("settles an attempt only while the record is that attempt: a refused one never erases the bet that landed", async () => {
    const { remember, remembered, settleAttempt } = await import("../src/lib/pm/position");
    withStore(() => {
      // the YES bundle landed and its tab wrote the placed bet; the NO bundle's tab then hears the chain refused its own
      remember(ref, { ...bet, signature: "ANA-YES" });
      expect(settleAttempt(ref, "ANA-NO", null)).toEqual({ ...bet, signature: "ANA-YES" });
      expect(remembered(ref)).toEqual({ ...bet, signature: "ANA-YES" });
      // while it is its own attempt, an outcome is written, and a refusal removes it
      remember(ref, { ...bet, pending: a });
      expect(settleAttempt(ref, "ANA-YES", { ...bet, signature: "ANA-YES" })).toEqual({
        ...bet,
        signature: "ANA-YES",
      });
      remember(ref, { ...bet, pending: b });
      expect(settleAttempt(ref, "ANA-NO", null)).toBeNull();
      expect(remembered(ref)).toBeNull();
    });
  });

  it("reads a record left by an unreleased build (still to buy, or pending with a via) as nothing", async () => {
    const { remembered } = await import("../src/lib/pm/position");
    const map = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => map.set(k, v),
    });
    try {
      const { remember } = await import("../src/lib/pm/position");
      remember(ref, { ...bet, unplaced: true } as never);
      expect(remembered(ref)).toBeNull();
      remember(ref, { ...bet, pending: { ...a, via: "borrow" } } as never);
      expect(remembered(ref)).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
