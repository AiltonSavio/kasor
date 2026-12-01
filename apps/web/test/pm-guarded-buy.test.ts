// Ticket 46, second review: the bet offered again on an open Loan is bought only for that Loan. Right before the wallet signs, the
// Loan is read again (still drawn, same number, same Player) and so is the kept bet (still to buy): Ana's terms dialog left open
// while the Bot sold the Card, or while another tab repaid it and drew Loan 232, signs nothing.
import { describe, expect, it, vi } from "vitest";
import { guardedBuy, LoanChanged } from "../src/lib/pm/unplaced";

const ref = { card: "card", loanNumber: 231n };
const pick = { market: "M", side: "yes" as const, title: "t", end: 1, minimum: 5 };
const unplaced = { market: "M", side: "yes" as const, title: "t", owner: "ana", unplaced: true as const };

function seams(
  loan: { state: string; loanNumber: bigint; player: string } | null,
  kept: object | null = unplaced,
) {
  const buy = vi.fn(async () => ({ placed: true as const, signature: "SWAP" }));
  return { buy, run: guardedBuy(ref, "ana", { readLoan: async () => loan, kept: () => kept as never, buy }) };
}

describe("buying a bet that was not placed", () => {
  it("buys while the same Loan is still drawn for the same Player and the bet is still to buy", async () => {
    const { buy, run } = seams({ state: "drawn", loanNumber: 231n, player: "ana" });
    expect(await run(pick)).toEqual({ placed: true, signature: "SWAP" });
    expect(buy).toHaveBeenCalledWith(pick);
  });

  it.each([
    ["the Loan closed (the Bot sold the Card)", null],
    ["another Loan was drawn on the Card", { state: "drawn", loanNumber: 232n, player: "ana" }],
    ["the Card is only deposited again", { state: "deposited", loanNumber: 232n, player: "ana" }],
    ["another Player's Loan", { state: "drawn", loanNumber: 231n, player: "ben" }],
  ])("signs nothing when %s", async (_why, loan) => {
    const { buy, run } = seams(loan);
    await expect(run(pick)).rejects.toBeInstanceOf(LoanChanged);
    expect(buy).not.toHaveBeenCalled();
  });

  it("signs nothing when another tab already bought or is buying it", async () => {
    for (const kept of [
      { ...unplaced, unplaced: undefined, signature: "SWAP" },
      { ...unplaced, pending: {} },
      null,
    ]) {
      const { buy, run } = seams({ state: "drawn", loanNumber: 231n, player: "ana" }, kept);
      await expect(run(pick)).rejects.toBeInstanceOf(LoanChanged);
      expect(buy).not.toHaveBeenCalled();
    }
  });
});

describe("whether a bet's Loan is still open, for its own page", () => {
  it("is open only while that Loan number is drawn: its winnings are then taken with the Repay, on the Card", async () => {
    const { loanStillOpen } = await import("../src/lib/pm/unplaced");
    expect(loanStillOpen({ state: "drawn", loanNumber: 231n }, ref)).toBe(true);
    expect(loanStillOpen({ state: "drawn", loanNumber: 232n }, ref)).toBe(false);
    expect(loanStillOpen({ state: "deposited", loanNumber: 231n }, ref)).toBe(false);
    expect(loanStillOpen(null, ref)).toBe(false);
  });
});

describe("the positions a wallet lists", () => {
  it("leave out a bet that was not placed: there is no position to show", async () => {
    const { positionsFor, remember } = await import("../src/lib/pm/position");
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
      remember({ card: "A", loanNumber: 1n }, { ...unplaced, owner: "ana" });
      remember(
        { card: "B", loanNumber: 2n },
        { ...unplaced, owner: "ana", unplaced: undefined, signature: "S" },
      );
      expect(positionsFor("ana").map((r) => r.ref.card)).toEqual(["B"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
