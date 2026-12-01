// A send whose answer was lost may have landed; the wait says where the money is when a bet was not placed.
import { describe, expect, it } from "vitest";
import { ConfirmationUnknown, mayHaveLanded, TransactionExpired } from "../src/lib/chain";
import { SendMaybeLanded } from "../src/lib/rpcRetry";
import { waitReduce, waitWords } from "../src/lib/wait";

describe("a send that may have landed", () => {
  it("a lost answer and a confirmation that never came may have landed; an expired or refused transaction did not", () => {
    expect(mayHaveLanded(new SendMaybeLanded())).toBe(true);
    expect(mayHaveLanded(new ConfirmationUnknown("The transaction did not confirm in time."))).toBe(true);
    expect(mayHaveLanded(new TransactionExpired())).toBe(false);
    expect(mayHaveLanded(new Error("Transaction simulation failed"))).toBe(false);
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
});
