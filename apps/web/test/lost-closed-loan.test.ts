import { describe, expect, it } from "vitest";
import type { LoanExit } from "../src/lib/exit";
import { closedHow } from "../src/lib/loanModel/derive";

const lost: LoanExit = {
  kind: "lost",
  loanNumber: 42n,
  card: "8QLm4qMQzG9AnCVTMsyB7Mo3ixNfvYZ2Cmv3DRcryjfy",
  player: "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR",
  principal: 30_000_000n,
  fee: 300_000n,
  receiptSwept: 0n,
  ownerNow: null,
};

describe("a closed Loan whose compressed Card was lost", () => {
  it("is shown as lost once its event is read, whether or not the Player had a Position", () => {
    for (const hadPosition of [false, true])
      expect(closedHow({ mine: false, hadPosition, exit: lost, exitRead: true })).toEqual({
        kind: "lost",
        exit: lost,
      });
  });

  it("is not called lost before its event is read", () => {
    expect(closedHow({ mine: false, hadPosition: false, exit: undefined, exitRead: false })).toEqual({
      kind: "none",
    });
  });
});
