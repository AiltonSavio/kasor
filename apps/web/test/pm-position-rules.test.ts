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
