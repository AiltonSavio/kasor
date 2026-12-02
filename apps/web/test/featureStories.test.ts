import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { predictionSteps, splitSteps } from "../src/lib/featureStories";
import type { GuideStep } from "../src/lib/guideSteps";

const caption = (s: GuideStep | undefined) => (s?.figure.kind === "scene" ? s.figure.caption : undefined);

// Ticket 104: each story is 4 to 5 steps telling, in order, what the ticket lists, and looks as its accepted cover does
// (ticket 96: C1, C4): step 1 carries the cover's own caption and title.
describe("the Predictions story", () => {
  const steps = predictionSteps();
  it("opens as the accepted cover C1: Yes pays $1 · No pays $0, Pick a side", () => {
    expect([caption(steps[0]), steps[0]?.title]).toEqual(["Yes pays $1 · No pays $0", "Pick a side"]);
  });
  it("picks a side, pays its price, the right side pays, then claims", () => {
    expect(steps.map((s) => s.title)).toEqual([
      "Pick a side",
      "Pay its price",
      "The right side pays",
      "Claim your winnings",
    ]);
  });
  it("states its figures per share, exactly, and names the fee and the price's move in the (i)", () => {
    expect(caption(steps[1])).toBe("Yes 62¢ · No 38¢ a share");
    expect(steps[1]?.detail).toMatch(/fee/);
    expect(steps[1]?.detail).toMatch(/moves the price/);
    expect(caption(steps[2])).toBe("10 Yes shares pay $10 if Yes");
  });
  it("never offers to sell a bet (the app has no way to), says 'result' rather than Settle, and promises no wallet", () => {
    const text = JSON.stringify(steps);
    expect(text).not.toMatch(/sell (it|your|a bet|any|before)|can sell/i);
    expect(text).not.toMatch(/settle/i);
    expect(text).not.toMatch(/wallet/i);
  });
});

describe("the Pack Split story", () => {
  const steps = splitSteps();
  it("opens as the accepted cover C4: $25 pack → 4 seats, Split a pack, one Card", () => {
    expect([caption(steps[0]), steps[0]?.title]).toEqual(["$25 pack → 4 seats", "Split a pack, one Card"]);
  });
  it("picks an answer, is bought when every seat is taken, goes to the true answer, refunds when not full", () => {
    expect(steps.map((s) => s.title)).toEqual([
      "Split a pack, one Card",
      "Pick an answer",
      "All taken? It's bought",
      "The true answer wins",
      "Not full? Money back",
    ]);
  });
  it("states the same 30 minutes the split screens do", () => {
    expect(caption(steps[4])).toBe("Refunded if not full in 30 min");
  });
});

describe("both stories", () => {
  it.each([
    ["Predictions", predictionSteps()],
    ["Pack Split", splitSteps()],
  ])(
    "%s: 4 to 5 steps, each a scene whose plate is in public/, titles short enough for one line",
    (_name, steps) => {
      expect(steps.length).toBeGreaterThanOrEqual(4);
      expect(steps.length).toBeLessThanOrEqual(5);
      for (const s of steps) {
        expect(s.figure.kind, s.title).toBe("scene");
        if (s.figure.kind === "scene")
          expect(existsSync(join(__dirname, "../public", s.figure.art)), s.figure.art).toBe(true);
        // the Borrow story's longest title, "Keep it, sell it or borrow", is the measured width that fits a 360 px phone
        expect(s.title.length, s.title).toBeLessThanOrEqual(26);
      }
    },
  );
});

describe("each step has only a caption and a title, as the accepted covers do", () => {
  it.each([
    ["Predictions", predictionSteps()],
    ["Pack Split", splitSteps()],
  ])("%s: no line under any title", (_name, steps) => {
    for (const s of steps) expect(s.line, s.title).toBeUndefined();
  });
});
