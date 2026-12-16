import { describe, expect, it } from "vitest";
import { borrowWords } from "../src/components/borrowWords";
import { ConfirmationUnknown, mayHaveLanded, TransactionExpired } from "../src/lib/chain";
import { SendMaybeLanded } from "../src/lib/rpcRetry";

describe("a send that may have landed", () => {
  it("a lost answer and a confirmation that never came may have landed; an expired or refused transaction did not", () => {
    expect(mayHaveLanded(new SendMaybeLanded())).toBe(true);
    expect(mayHaveLanded(new ConfirmationUnknown("The transaction did not confirm in time."))).toBe(true);
    expect(mayHaveLanded(new TransactionExpired())).toBe(false);
    expect(mayHaveLanded(new Error("Transaction simulation failed"))).toBe(false);
  });
});

describe("what the wait says after a trade that was not opened", () => {
  const about = {
    choice: {
      kind: "perps",
      principal: 5_000_000n,
      minDeadline: 0n,
      market: "SOL",
      side: "long",
      leverage: 3,
    } as const,
    owed: 5_050_000n,
  };
  const failed = (words?: { line?: string; hint: string }) => {
    const v = borrowWords(
      {
        at: "stopped",
        about,
        step: "place",
        borrowed: true,
        held: false,
        why: "failed",
        message: "m",
        again: false,
        words,
      },
      { walletName: "Wallet", now: 0 },
    );
    return { line: v.line, hint: v.hint };
  };

  it("says where the money is when nothing else is known", () => {
    expect(failed()).toEqual({
      line: "The trade was not opened",
      hint: "The $5 you borrowed is in your wallet.",
    });
  });
});
