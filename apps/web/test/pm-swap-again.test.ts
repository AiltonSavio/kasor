// A Loan that paid out without its swap (declined, refused by the chain, a price past the minimum) offers the swap again:
// the market is read afresh, the terms on offer now are put to the Player, and only a yes signs anything.
import { describe, expect, it, vi } from "vitest";
import type { Market, PmPick } from "../src/lib/pm/market";
import { swapAgain } from "../src/lib/pm/retry";
import type { BetFigures } from "../src/lib/predictRun";

const market: Market = {
  start: 100,
  end: 43300,
  last: 100,
  liquidity: 10000000 * Math.sqrt((2 * Math.PI) / 43200),
  yes: 10000000,
  no: 10000000,
  winner: 0,
  title: "Question?",
  market: "market",
  mint: "mint",
  creator: "builder",
};
const retry = {
  loanNumber: 7n,
  amount: 5_000_000n,
  pm: { market: "market", side: "yes" as const, minimum: 9_999_999, title: "Question?", end: 43300 },
};
const run = (over: Partial<Parameters<typeof swapAgain>[0]> = {}) => {
  const confirm = vi.fn(async (_figures: BetFigures) => true);
  const buy = vi.fn(async (_pick: PmPick) => ({ placed: true as const, signature: "swap" }));
  const input = { retry, now: 200, markets: async () => [market], confirm, buy, ...over };
  return { confirm, buy, result: swapAgain(input) };
};

describe("the swap again, for a Loan that paid out without it", () => {
  it("puts the terms on offer now to the Player, then buys with the minimum of those terms", async () => {
    const { confirm, buy, result } = run();
    expect(await result).toEqual({ placed: true, signature: "swap" });
    const figures = confirm.mock.calls[0]?.[0] as BetFigures;
    expect(figures).toMatchObject({
      amount: 5_000_000n,
      label: "YES",
      stage: "after-loan",
      feeUsd: 100_000n,
    });
    const pick = buy.mock.calls[0]?.[0] as PmPick;
    // the old minimum (9.999999) is gone: the new one is 1% under the payout shown in the dialog
    expect(BigInt(pick.minimum)).toBe(((figures.payoutUsd ?? 0n) * 99n) / 100n);
    expect(pick).toMatchObject({ market: "market", side: "yes", end: 43300 });
  });

  it("a no signs nothing and the swap can be offered again", async () => {
    const { buy, result } = run({ confirm: async () => false });
    expect(await result).toEqual({
      placed: false,
      again: true,
      message: "The swap was not made. The $5 you borrowed is in your wallet.",
    });
    expect(buy).not.toHaveBeenCalled();
  });

  it("a market that closed or left the list ends the offer: Repay is what is left", async () => {
    for (const markets of [async () => [], async () => [{ ...market, end: 150 }]]) {
      const { confirm, result } = run({ markets });
      expect(await result).toEqual({
        placed: false,
        again: false,
        message:
          "This market is no longer open. The $5 you borrowed is in your wallet: repay it to take your Card back.",
      });
      expect(confirm).not.toHaveBeenCalled();
    }
  });

  it("a market list that could not be read keeps the offer", async () => {
    const { result } = run({
      markets: async () => {
        throw new Error("503");
      },
    });
    expect(await result).toEqual({
      placed: false,
      again: true,
      message: "The market could not be read. Try again in a moment.",
    });
  });

  it("a swap the chain refused keeps the offer; one whose answer was lost ends it and points to the Card", async () => {
    const refused = run({ buy: async () => ({ placed: false, maybe: false }) });
    expect(await refused.result).toMatchObject({ placed: false, again: true });
    const lost = run({ buy: async () => ({ placed: false, maybe: true }) });
    expect(await lost.result).toEqual({
      placed: false,
      again: false,
      message:
        "Your Loan is open. We could not confirm the swap: it may have gone through. Check your position on the Card.",
    });
  });
});
