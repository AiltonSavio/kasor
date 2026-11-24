import { describe, expect, it } from "vitest";
import {
  AUTO_TEAR_MS,
  DONE_AT,
  grabSide,
  releaseOutcome,
  startTear,
  tearAutoStep,
  tearMove,
} from "@/lib/rip3d/tear";

describe("the tear follows the Player's finger across the top of the pack", () => {
  it("starts from the corner the finger is near, and from the far side of the middle by the first move", () => {
    expect(grabSide(0.1, 0)).toBe("left");
    expect(grabSide(0.9, 0)).toBe("right");
    expect(grabSide(0.5, 12)).toBe("left"); // moving right tears from the left corner
    expect(grabSide(0.5, -12)).toBe("right");
    expect(grabSide(0.5, 2)).toBeUndefined(); // not moved far enough to know
  });

  it("measures progress as how far the finger has come from the start corner", () => {
    let t = startTear("left");
    t = tearMove(t, 0.25);
    expect(t.progress).toBeCloseTo(0.25);
    t = tearMove(t, 0.7);
    expect(t.progress).toBeCloseTo(0.7);
    const right = tearMove(startTear("right"), 0.3);
    expect(right.progress).toBeCloseTo(0.7);
  });

  it("never un-tears while the finger is down, even when it moves back", () => {
    let t = startTear("left");
    t = tearMove(t, 0.6);
    t = tearMove(t, 0.2);
    expect(t.progress).toBeCloseTo(0.6);
  });

  it("counts the far corner as done a little before the very edge", () => {
    expect(tearMove(startTear("left"), 0.97).progress).toBe(1);
    expect(tearMove(startTear("left"), 0.9).progress).toBeLessThan(1);
    expect(DONE_AT).toBeLessThan(1);
  });

  it("clamps fractions outside the pack", () => {
    expect(tearMove(startTear("left"), -0.4).progress).toBe(0);
    expect(tearMove(startTear("left"), 1.8).progress).toBe(1);
  });

  it("lets go: a tap or a drag past halfway finishes by itself, a short drag mends", () => {
    expect(releaseOutcome(0, false)).toBe("auto");
    expect(releaseOutcome(0.55, true)).toBe("auto");
    expect(releaseOutcome(0.3, true)).toBe("mend");
  });

  it("tears by itself from the corner to the other in the automatic time", () => {
    let t = startTear("left");
    let ms = 0;
    while (t.progress < 1 && ms < 5000) {
      t = tearAutoStep(t, 16);
      ms += 16;
    }
    expect(t.progress).toBe(1);
    expect(ms).toBeGreaterThanOrEqual(AUTO_TEAR_MS - 16);
    expect(ms).toBeLessThanOrEqual(AUTO_TEAR_MS + 32);
  });

  it("mends back to the start when the drag was short", () => {
    let t = tearMove(startTear("left"), 0.3);
    for (let i = 0; i < 100; i++) t = tearAutoStep(t, 16, "mend");
    expect(t.progress).toBe(0);
  });
});
