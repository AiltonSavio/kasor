import { describe, expect, it } from "vitest";
import { dotsOf, startWait, type WaitState, waitReduce, waitWords } from "../src/lib/wait";

const bet = { kind: "bet" as const, amount: "$15.61", walletName: "Phantom" };
const trade = { kind: "trade" as const, amount: "$15.61", walletName: "Demo wallet" };
const run = (events: Parameters<typeof waitReduce>[1][], resume = false) =>
  events.reduce<WaitState>(waitReduce, startWait(resume));

describe("the wait after Place bet or Open trade follows the real steps", () => {
  it("starts on Secure your Card, or on Borrow when the Card is already secured", () => {
    expect(dotsOf(startWait(false))).toEqual(["now", "todo", "todo"]);
    expect(dotsOf(startWait(true))).toEqual(["done", "now", "todo"]);
  });

  it("moves its dots as the run reports each step, never backwards", () => {
    const s = run([
      { type: "progress", step: "secure", approving: true },
      { type: "progress", step: "borrow", approving: false },
      { type: "progress", step: "borrow", approving: true },
    ]);
    expect(dotsOf(s)).toEqual(["done", "now", "todo"]);
    expect(dotsOf(waitReduce(s, { type: "progress", step: "secure", approving: false }))).toEqual([
      "done",
      "now",
      "todo",
    ]);
    expect(dotsOf(waitReduce(s, { type: "progress", step: "place", approving: false }))).toEqual([
      "done",
      "done",
      "now",
    ]);
  });

  it("names the step in one line, and asks for the wallet only while it waits for it", () => {
    expect(waitWords(run([{ type: "progress", step: "secure", approving: true }]), bet)).toEqual({
      line: "Securing your Card",
      hint: "Approve in your wallet",
    });
    expect(waitWords(run([{ type: "progress", step: "borrow", approving: false }]), bet)).toEqual({
      line: "Borrowing $15.61",
    });
    expect(waitWords(run([{ type: "progress", step: "place", approving: true }]), bet).line).toBe(
      "Placing your bet",
    );
    expect(waitWords(run([{ type: "progress", step: "place", approving: true }]), trade)).toEqual({
      line: "Opening the trade",
      hint: "Approving with your demo wallet",
    });
  });

  it("ends with every dot done and the result named", () => {
    const s = run([{ type: "progress", step: "place", approving: false }, { type: "done" }]);
    expect(dotsOf(s)).toEqual(["done", "done", "done"]);
    expect(waitWords(s, bet).line).toBe("Bet placed");
    expect(waitWords(s, trade).line).toBe("Trade open");
  });

  it("a failure before the Loan says why, and the step it stopped at", () => {
    const s = run([
      { type: "progress", step: "secure", approving: true },
      { type: "failed", borrowed: false, message: "You declined in your wallet." },
    ]);
    expect(dotsOf(s)).toEqual(["failed", "todo", "todo"]);
    expect(waitWords(s, trade)).toEqual({
      line: "The trade was not opened",
      hint: "You declined in your wallet.",
    });
  });

  it("a failure after the Loan says the money is safe", () => {
    const s = run([
      { type: "progress", step: "place", approving: true },
      { type: "failed", borrowed: true, message: "The market closed." },
    ]);
    expect(dotsOf(s)).toEqual(["done", "done", "failed"]);
    expect(waitWords(s, bet)).toEqual({
      line: "The bet was not placed",
      hint: "The $15.61 you borrowed is in your wallet.",
    });
  });
});
