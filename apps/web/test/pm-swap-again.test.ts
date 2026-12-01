// A Loan that paid out without its swap (declined, refused by the chain, a price past the minimum) offers the swap again:
// the market is read afresh, the terms on offer now are put to the Player, and only a yes signs anything.
import { describe, expect, it, vi } from "vitest";
import { ConfirmationUnknown, mayHaveLanded, TransactionExpired } from "../src/lib/chain";
import type { Market, PmPick } from "../src/lib/pm/market";
import { buyForLoan } from "../src/lib/pm/position";
import { swapAgain, UNCONFIRMED_WORDS } from "../src/lib/pm/retry";
import type { BetFigures } from "../src/lib/predictRun";
import { SendMaybeLanded } from "../src/lib/rpcRetry";
import { waitReduce, waitWords } from "../src/lib/wait";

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
      const closed =
        "This market is no longer open. The $5 you borrowed is in your wallet: repay it to take your Card back.";
      expect(await result).toEqual({ placed: false, again: false, message: closed, words: { hint: closed } });
      expect(confirm).not.toHaveBeenCalled();
    }
  });

  it("a market list that could not be read keeps the offer", async () => {
    const { result } = run({
      markets: async () => {
        throw new Error("503");
      },
    });
    const unread = "The market could not be read. Try again in a moment.";
    expect(await result).toEqual({ placed: false, again: true, message: unread, words: { hint: unread } });
  });

  it("a swap the chain refused keeps the offer; one whose answer was lost ends it and points to the Card", async () => {
    const refused = run({ buy: async () => ({ placed: false, maybe: false }) });
    expect(await refused.result).toMatchObject({ placed: false, again: true });
    const lost = run({ buy: async () => ({ placed: false, maybe: true }) });
    expect(await lost.result).toEqual({
      placed: false,
      again: false,
      words: UNCONFIRMED_WORDS,
      message:
        "Your Loan is open. We could not confirm the swap: it may have gone through. Check your position on the Card.",
    });
  });
});

describe("a swap that may have landed is never offered again", () => {
  it("a lost answer and a confirmation that never came may have landed; an expired or refused transaction did not", () => {
    expect(mayHaveLanded(new SendMaybeLanded())).toBe(true);
    expect(mayHaveLanded(new ConfirmationUnknown("The transaction did not confirm in time."))).toBe(true);
    expect(mayHaveLanded(new TransactionExpired())).toBe(false);
    expect(mayHaveLanded(new Error("Transaction simulation failed"))).toBe(false);
  });

  it("a confirmation that never came is reported as maybe, so no second swap is offered", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined });
    try {
      const result = await buyForLoan(
        { card: "card", loanNumber: 7n },
        { market: "market", title: "Question?", side: "yes", owner: "wallet" },
        {
          sign: async () => ({ signature: "sig", lastValidBlockHeight: 100n }),
          send: async () => {
            throw new ConfirmationUnknown("Could not read the result from the network.");
          },
        },
      );
      expect(result).toEqual({ placed: false, maybe: true });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("what the wait says after a swap that was not made", () => {
  const ctx = { kind: "bet" as const, amount: "$5", walletName: "Wallet" };
  const running = { phase: "running" as const, step: "place" as const, approving: false };
  const failed = (words?: { line?: string; hint: string }) =>
    waitWords(waitReduce(running, { type: "failed", borrowed: true, message: "m", words }), ctx);

  it("says where the money is when nothing else is known", () => {
    expect(failed()).toEqual({
      line: "The bet was not placed",
      hint: "The $5 you borrowed is in your wallet.",
    });
  });

  it("says the market closed in the run's own words, and never says the bet was not placed when it may have been", () => {
    expect(failed({ hint: "This market is no longer open." })).toEqual({
      line: "The bet was not placed",
      hint: "This market is no longer open.",
    });
    expect(failed(UNCONFIRMED_WORDS)).toEqual({
      line: "We could not confirm your bet",
      hint: "It may have gone through. Check your position on the Card before betting again.",
    });
  });
});
