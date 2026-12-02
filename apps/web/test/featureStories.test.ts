import { describe, expect, it } from "vitest";
import { predictionSteps, splitSteps } from "../src/lib/featureStories";
import type { GuideFigure } from "../src/lib/guideSteps";

const figure = <K extends GuideFigure["kind"]>(f: GuideFigure, kind: K) => {
  expect(f.kind).toBe(kind);
  return f as Extract<GuideFigure, { kind: K }>;
};

// Ticket 104: each story is 4 to 5 steps telling, in order, what the ticket lists; each title is one short line (the guide
// never wraps a title).
describe("the Predictions story", () => {
  const steps = predictionSteps();
  it("picks a side, pays its price, pays $1 a share if right, then claims", () => {
    expect(steps.map((s) => s.title)).toEqual([
      "Pick a side",
      "Pay its price",
      "Right pays $1 a share",
      "Claim your winnings",
    ]);
  });
  it("states its figures per share, exactly: Yes at 62¢, No at 38¢, $1 a share if right and $0 if wrong", () => {
    const [, price, payout, claim] = steps.map((s) => s.figure) as GuideFigure[];
    const p = figure(price as GuideFigure, "coins");
    expect([p.yes.price, p.no.price, p.caption]).toEqual(["62¢", "38¢", "One Yes share costs 62¢"]);
    const o = figure(payout as GuideFigure, "coins");
    expect([o.yes.under, o.no.under, o.no.dim]).toEqual(["$1 if Yes", "$0 if No", true]);
    const c = figure(claim as GuideFigure, "claim");
    expect([c.amount, c.caption]).toEqual(["$10", "claimed for 10 Yes shares"]);
  });
  it("says the fee and the price's move come out of a bet, since the per-share price alone overstates what it buys", () => {
    expect(steps[1]?.detail).toMatch(/fee/);
    expect(steps[1]?.detail).toMatch(/moves the price/);
  });
  it("uses the app's own words for a market's end: its result is in (Settle is a Card's sale), and no wallet promise", () => {
    const text = JSON.stringify(steps);
    expect(text).not.toMatch(/settle/i);
    expect(text).not.toMatch(/wallet/i);
  });
  it("never offers to sell a bet: the app has no way to", () => {
    expect(JSON.stringify(steps)).not.toMatch(/sell (it|your|a bet|any|before)|can sell/i);
  });
});

describe("the Pack Split story", () => {
  const steps = splitSteps();
  it("picks an answer, pays a share, is bought when full, goes to the true answer, refunds when not full", () => {
    expect(steps.map((s) => s.title)).toEqual([
      "Pick an answer",
      "Pay your share",
      "All taken? It's bought",
      "The true answer wins",
      "Not full? Money back",
    ]);
  });
  it("the answers' prices add up to the $25 pack, and the Player's answer is the one the Card shows", () => {
    const answers = figure(steps[1]?.figure as GuideFigure, "answers");
    expect(answers.answers.map((a) => a.price)).toEqual(["$9", "$7", "$5", "$4"]);
    expect(answers.answers[answers.picked]?.label).toBe("PSA 10");
    expect(figure(steps[3]?.figure as GuideFigure, "repay")).toEqual({
      kind: "repay",
      caption: "PSA 10 · yours",
    });
    expect(figure(steps[0]?.figure as GuideFigure, "seats").caption).toBe("$25 pack → 4 answers");
  });
  it("one key is taken when the Player picks, all four when it is bought", () => {
    expect(figure(steps[0]?.figure as GuideFigure, "seats").taken).toBe(1);
    expect(figure(steps[2]?.figure as GuideFigure, "seats")).toMatchObject({ taken: 4, of: 4 });
  });
  it("states the same 30 minutes the split screens do", () => {
    expect(steps[4]?.line).toBe("If an answer is still free after 30 min, everyone is refunded.");
  });
});

describe("both stories", () => {
  it.each([
    ["Predictions", predictionSteps()],
    ["Pack Split", splitSteps()],
  ])("%s: 4 to 5 steps, titles short enough for one line", (_name, steps) => {
    expect(steps.length).toBeGreaterThanOrEqual(4);
    expect(steps.length).toBeLessThanOrEqual(5);
    // the Borrow story's longest title, "Keep it, sell it or borrow", is the measured width that fits a 360 px phone
    for (const s of steps) expect(s.title.length, s.title).toBeLessThanOrEqual(26);
  });
});
