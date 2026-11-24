import { describe, expect, it } from "vitest";
import { FINISH_AT, finishesOnRelease, gestureOf, MOVE_PX } from "@/lib/rip3d/swipe";

describe("what a finger on the pack means", () => {
  const down = { x: 100, y: 500 };

  it("is a tap while the finger has hardly moved", () => {
    expect(gestureOf(down, { x: 103, y: 502 })).toBe("tap");
  });

  it("is a swipe once it has moved sideways, wherever on the pack it started", () => {
    expect(gestureOf({ x: 100, y: 120 }, { x: 160, y: 124 })).toBe("swipe");
    expect(gestureOf({ x: 100, y: 700 }, { x: 40, y: 690 })).toBe("swipe");
  });

  it("is still a swipe when the finger drifts a little up or down, as fingers do", () => {
    expect(gestureOf(down, { x: 190, y: 560 })).toBe("swipe");
  });

  it("is not a swipe when it goes mostly up or down", () => {
    expect(gestureOf(down, { x: 120, y: 620 })).toBe("vertical");
    expect(gestureOf(down, { x: 100, y: 380 })).toBe("vertical");
  });

  it("needs more than a wobble to count as moved", () => {
    expect(gestureOf(down, { x: 100 + MOVE_PX - 1, y: 500 })).toBe("tap");
    expect(gestureOf(down, { x: 100 + MOVE_PX + 1, y: 500 })).toBe("swipe");
  });

  it("finishes the tear by itself when the swipe went far enough, and lets a short flick go", () => {
    expect(finishesOnRelease(FINISH_AT + 0.05)).toBe(true);
    expect(finishesOnRelease(FINISH_AT - 0.05)).toBe(false);
  });
});
