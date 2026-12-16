import { describe, expect, it } from "vitest";
import { borrowWords } from "../src/components/borrowWords";
import { runDots, runReduce, runStepNames, runWords, startRun } from "../src/lib/runWait";

const ctx = { amount: "$9.50", walletName: "Phantom" };

describe("each action shows its own real steps", () => {
  it("Sell has two: Selling your Card, then Paid to your wallet", () => {
    expect(runStepNames("sell")).toEqual(["Sell your Card", "Paid to your wallet"]);
    expect(runWords(startRun("sell"), ctx).line).toBe("Selling your Card");
    const paying = runReduce(startRun("sell"), { type: "progress", step: 1, approving: false });
    expect(runWords(paying, ctx).line).toBe("Paying $9.50 to your wallet");
    expect(runWords(runReduce(paying, { type: "done" }), ctx).line).toBe("Paid $9.50 to your wallet");
  });
  it("Repay: Repaying $X, then Card returned", () => {
    expect(runWords(startRun("repay"), ctx).line).toBe("Repaying $9.50");
    expect(runStepNames("repay")).toHaveLength(2);
    expect(runWords(runReduce(startRun("repay"), { type: "done" }), ctx).line).toBe("Card returned");
  });
  it("Give up: Selling your Card, Loan repaid, Paid to your wallet", () => {
    expect(runStepNames("giveup")).toEqual(["Sell your Card", "Loan repaid", "Paid to your wallet"]);
    const s = runReduce(startRun("giveup"), { type: "progress", step: 1, approving: false });
    expect(runWords(s, ctx).line).toBe("Confirming your payout");
    expect(runWords(runReduce(s, { type: "done" }), ctx).line).toBe("Paid $9.50 to your wallet");
  });
  it("Collect: Collecting $X, then Paid to your wallet", () => {
    expect(runWords(startRun("collect"), ctx).line).toBe("Collecting $9.50");
    expect(runStepNames("collect")).toEqual(["Collect your share", "Paid to your wallet"]);
  });
});

describe("a step is ticked only when the run reports it", () => {
  it("starts with the first step in progress and the rest to come", () => {
    expect(runDots(startRun("giveup"))).toEqual(["now", "todo", "todo"]);
  });
  it("ticks a step when the next one starts, never backwards", () => {
    const s = runReduce(startRun("giveup"), { type: "progress", step: 1, approving: false });
    expect(runDots(s)).toEqual(["done", "now", "todo"]);
    expect(runDots(runReduce(s, { type: "progress", step: 0, approving: false }))).toEqual([
      "done",
      "now",
      "todo",
    ]);
  });
  it("ticks every step only on done", () => {
    expect(runDots(runReduce(startRun("sell"), { type: "done" }))).toEqual(["done", "done"]);
  });
  it("asks for the wallet only while it waits for it", () => {
    const s = runReduce(startRun("sell"), { type: "progress", step: 0, approving: true });
    expect(runWords(s, ctx).hint).toBe("Approve in your wallet");
    expect(runWords(runReduce(s, { type: "progress", step: 0, approving: false }), ctx).hint).toBeUndefined();
  });
});

describe("a failure stops on the step that failed and shows nothing as done", () => {
  it("marks the failed step, keeps earlier ticks, and says it in one sentence", () => {
    const s = runReduce(runReduce(startRun("giveup"), { type: "progress", step: 1, approving: false }), {
      type: "failed",
      message: "You declined in your wallet.",
    });
    expect(runDots(s)).toEqual(["done", "failed", "todo"]);
    expect(runWords(s, ctx)).toEqual({
      line: "Your Card was not sold",
      hint: "You declined in your wallet.",
    });
  });
  it("is final: a late event changes nothing", () => {
    const failed = runReduce(startRun("sell"), { type: "failed", message: "x" });
    expect(runReduce(failed, { type: "done" })).toBe(failed);
  });
  it("names each action's failure", () => {
    const f = (k: Parameters<typeof startRun>[0]) =>
      runWords(runReduce(startRun(k), { type: "failed", message: "m" }), ctx).line;
    expect(f("sell")).toBe("Your Card was not sold");
    expect(f("repay")).toBe("The Loan was not repaid");
    expect(f("giveup")).toBe("Your Card was not sold");
    expect(f("collect")).toBe("Your share was not collected");
  });
});

describe("a send whose answer was lost does not claim it failed", () => {
  it("says it cannot tell yet, and keeps the Player's words", () => {
    const s = runReduce(startRun("repay"), { type: "failed", message: "Check Your Cards.", unsure: true });
    expect(runWords(s, ctx)).toEqual({
      line: "We can't tell yet if it went through",
      hint: "Check Your Cards.",
    });
    expect(runDots(s)).toEqual(["failed", "todo"]);
  });
});

describe("Borrow's lines are literal", () => {
  it("keeps the words the Player has always read", () => {
    const about = {
      choice: {
        kind: "perps",
        principal: 15_610_000n,
        minDeadline: 0n,
        market: "SOL",
        side: "long",
        leverage: 3,
      } as const,
      owed: 15_760_000n,
    };
    const at = (step: "secure" | "borrow") =>
      borrowWords({ at: "running", about, step, wallet: false }, { walletName: "Phantom", now: 0 });
    expect(at("secure").line).toBe("Securing your Card");
    expect(at("borrow").line).toBe("Borrowing $15.61");
    expect(at("borrow").dots).toEqual(["done", "now", "todo"]);
  });
});

describe("ticket 69: Close trade on the same wait", () => {
  const back = { amount: "$34.12", walletName: "Phantom" };
  it("closes on Phoenix, moves the USDC, and ends on what is back in the wallet", () => {
    expect(runStepNames("close")).toEqual(["Close the trade", "Back in your wallet"]);
    expect(runWords(startRun("close"), back).line).toBe("Closing your trade on Phoenix");
    const moving = runReduce(startRun("close"), { type: "progress", step: 1, approving: true });
    expect(runWords(moving, back)).toEqual({
      line: "Moving $34.12 to your wallet",
      hint: "Approve in your wallet",
    });
    expect(runWords(runReduce(moving, { type: "done" }), back).line).toBe("$34.12 back in your wallet");
  });
  it("a failure names what did not happen: the close, or only the move once the trade is closed", () => {
    const failed = (step: number) =>
      runWords(
        runReduce(runReduce(startRun("close"), { type: "progress", step, approving: false }), {
          type: "failed",
          message: "You declined in your wallet.",
        }),
        back,
      ).line;
    expect(failed(0)).toBe("The trade was not closed");
    expect(failed(1)).toBe("Your trade is closed. Its USDC is still on Phoenix");
  });
});
