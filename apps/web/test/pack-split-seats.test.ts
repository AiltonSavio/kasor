import { describe, expect, it } from "vitest";
import { seatRow } from "../src/lib/packSplit/view";
import { splitsWithSeat } from "../src/server/packSplit/seats";
import { BEN, gradeSplit, ME, NOW } from "./fixtures/pack-split";

const CARD = "D2FypwuduvUKScphba31rfVgzfgBUNeLUeS32Ni81s69";
const decided = gradeSplit({ state: "Closed", outcome: { card: CARD, answer: 0 } });

describe("the way back to a split, on Your Cards", () => {
  it("names the Player's answer and the time left while the split fills", () => {
    expect(seatRow(gradeSplit(), ME, NOW, false)).toEqual({ answer: "PSA 10", line: "22m left to fill" });
    expect(seatRow(gradeSplit(), BEN, NOW, false)).toEqual({ answer: "PSA 9", line: "22m left to fill" });
  });

  it("says what is happening after it fills", () => {
    expect(seatRow(gradeSplit({ state: "Full" }), ME, NOW, false)?.line).toBe("Buying the pack");
    expect(seatRow(gradeSplit({ state: "Paid" }), ME, NOW, false)?.line).toBe("Opening the pack");
  });

  it("stays while the Player's money is on its way back, and goes once it is back", () => {
    expect(seatRow(gradeSplit({ joinDeadline: NOW - 1 }), ME, NOW, false)?.line).toBe(
      "Money on its way back",
    );
    const back = gradeSplit({
      state: "Refunding",
      answers: gradeSplit().answers.map((a) => ({ ...a, refunded: true })),
    });
    expect(seatRow(back, ME, NOW, false)).toBeUndefined();
  });

  it("stays on a decided split until the Player has watched it open", () => {
    expect(seatRow(decided, ME, NOW, false)).toEqual({ answer: "PSA 10", line: "The Card is yours" });
    expect(seatRow(decided, BEN, NOW, false)).toEqual({ answer: "PSA 9", line: "See what came out" });
    expect(seatRow(decided, ME, NOW, true)).toBeUndefined();
  });

  it("is not shown to someone with no seat", () => {
    expect(seatRow(gradeSplit(), "Carla111111111111111111111111111111111111111", NOW, false)).toBeUndefined();
    expect(seatRow(gradeSplit(), undefined, NOW, false)).toBeUndefined();
  });
});

describe("the splits a Player has a seat in", () => {
  const other = gradeSplit({
    address: "Split2222222222222222222222222222222222222",
    answers: gradeSplit().answers.map((a) => (a.holder === ME ? { ...a, holder: BEN } : a)),
  });

  it("are the running ones they hold an answer in", () => {
    expect(splitsWithSeat(ME, [gradeSplit(), other], [], NOW).map((s) => s.address)).toEqual([
      gradeSplit().address,
    ]);
  });

  it("include a decided one until its own last deadline, about a day after it opened", () => {
    expect(splitsWithSeat(ME, [], [decided], NOW)).toEqual([decided]);
    const old = { ...decided, decideDeadline: NOW - 1 };
    expect(splitsWithSeat(ME, [], [old], NOW)).toEqual([]);
  });

  it("list a split once, as the chain has it, while its outcome is also on file", () => {
    expect(splitsWithSeat(ME, [gradeSplit({ state: "Done" })], [decided], NOW)).toEqual([decided]);
  });
});
