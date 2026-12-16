import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { splitSteps } from "../src/lib/featureStories";
import type { GuideStep } from "../src/lib/guideSteps";

const caption = (s: GuideStep | undefined) => (s?.figure.kind === "scene" ? s.figure.caption : undefined);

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
  it("has 4 to 5 steps, each a scene whose plate is in public/, titles short enough for one line", () => {
    expect(steps.length).toBeGreaterThanOrEqual(4);
    expect(steps.length).toBeLessThanOrEqual(5);
    for (const s of steps) {
      expect(s.figure.kind, s.title).toBe("scene");
      if (s.figure.kind === "scene")
        expect(existsSync(join(__dirname, "../public", s.figure.art)), s.figure.art).toBe(true);
      expect(s.title.length, s.title).toBeLessThanOrEqual(26);
    }
  });
  it("has no line under any title", () => {
    for (const s of steps) expect(s.line, s.title).toBeUndefined();
  });
});
