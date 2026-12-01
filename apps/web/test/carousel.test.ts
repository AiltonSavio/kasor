import { describe, expect, it } from "vitest";
import {
  beamLevel,
  classifyPointer,
  dragPosition,
  hexToRgb,
  isSettled,
  lightAt,
  nearness,
  settleTarget,
  slotCss,
  slotFor,
  springStep,
  tapAction,
} from "../src/lib/carousel";

describe("slotFor", () => {
  it("puts the centre pack in the middle, largest and face on", () => {
    expect(slotFor(0, 200)).toMatchObject({ x: 0, scale: 1, rotateY: 0, opacity: 1, z: 100 });
  });
  it("shrinks, turns away and fades neighbours, on the side they are on", () => {
    const right = slotFor(1, 200);
    const left = slotFor(-1, 200);
    expect(right.x).toBe(200);
    expect(left.x).toBe(-200);
    expect(right.scale).toBeLessThan(1);
    expect(right.rotateY).toBe(-left.rotateY);
    expect(right.z).toBeLessThan(100);
    expect(slotFor(2, 200).opacity).toBeLessThan(right.opacity);
  });
  it("hides packs far from the centre", () => {
    expect(slotFor(3, 200).opacity).toBe(0);
  });
  it("moves smoothly between packs: halfway is between the two", () => {
    const half = slotFor(0.5, 200);
    expect(half.x).toBe(100);
    expect(half.scale).toBeLessThan(1);
    expect(half.scale).toBeGreaterThan(slotFor(1, 200).scale);
  });
});

describe("dragPosition", () => {
  it("follows the finger: dragging left by one step moves to the next pack", () => {
    expect(dragPosition(1, -200, 200, 4)).toBe(2);
    expect(dragPosition(1, 100, 200, 4)).toBe(0.5);
  });
  it("resists past the ends", () => {
    expect(dragPosition(0, 200, 200, 4)).toBeCloseTo(-0.35);
    expect(dragPosition(3, -200, 200, 4)).toBeCloseTo(3.35);
  });
});

describe("settleTarget", () => {
  it("snaps to the nearest pack when released slowly", () => {
    expect(settleTarget(1.3, 0, 4)).toBe(1);
    expect(settleTarget(1.6, 0, 4)).toBe(2);
  });
  it("a quick flick carries on to the next pack", () => {
    expect(settleTarget(1.2, 3, 4)).toBe(2);
    expect(settleTarget(1.2, -3, 4)).toBe(1);
  });
  it("never leaves the list", () => {
    expect(settleTarget(-0.4, -9, 4)).toBe(0);
    expect(settleTarget(3.4, 9, 4)).toBe(3);
  });
});

describe("springStep", () => {
  it("settles on the target and keeps the velocity it was given", () => {
    let s = { pos: 0, vel: 4 };
    const first = springStep(s, 1, 1 / 60);
    expect(first.pos).toBeGreaterThan(0);
    for (let i = 0; i < 240; i++) s = springStep(s, 1, 1 / 60);
    expect(isSettled(s, 1)).toBe(true);
  });
  it("is interruptible: a new target from mid-flight carries the current velocity", () => {
    let s = { pos: 0, vel: 0 };
    for (let i = 0; i < 6; i++) s = springStep(s, 1, 1 / 60);
    expect(s.vel).toBeGreaterThan(0);
    const next = springStep(s, 0, 1 / 60);
    expect(next.pos).toBeGreaterThan(s.pos - 0.5);
  });
});

describe("lightAt", () => {
  it("is the accent of a pack when centred and blends between two packs", () => {
    const accents = ["#ff0000", "#0000ff"];
    expect(lightAt(0, accents)).toEqual([255, 0, 0]);
    expect(lightAt(1, accents)).toEqual([0, 0, 255]);
    expect(lightAt(0.5, accents)).toEqual([128, 0, 128]);
    expect(hexToRgb("#fdb52a")).toEqual([253, 181, 42]);
  });
});

describe("tap versus drag", () => {
  it("a short, still press is a tap; any real movement is a drag", () => {
    expect(classifyPointer({ dx: 0, dy: 0, ms: 80 })).toBe("tap");
    expect(classifyPointer({ dx: 4, dy: 3, ms: 120 })).toBe("tap");
    expect(classifyPointer({ dx: 6, dy: 0, ms: 80 })).toBe("drag");
    expect(classifyPointer({ dx: -40, dy: 2, ms: 200 })).toBe("drag");
    expect(classifyPointer({ dx: 0, dy: 12, ms: 90 })).toBe("drag");
  });
  it("a long still press is neither", () => {
    expect(classifyPointer({ dx: 0, dy: 0, ms: 900 })).toBe("press");
  });
  it("the end of a drag never opens a pack, even when it ends over the centre pack", () => {
    expect(tapAction("drag", 1, 1)).toEqual({ kind: "none" });
    expect(tapAction("press", 1, 1)).toEqual({ kind: "none" });
  });
  it("a tap on the centre pack opens it and a tap on a neighbour selects it", () => {
    expect(tapAction("tap", 2, 2)).toEqual({ kind: "open", index: 2 });
    expect(tapAction("tap", 3, 2)).toEqual({ kind: "select", index: 3 });
    expect(tapAction("tap", undefined, 2)).toEqual({ kind: "none" });
  });
});

describe("the spotlight", () => {
  it("lights a pack fully under it and not at all a pack away", () => {
    expect(nearness(0)).toBe(1);
    expect(nearness(-0.25)).toBe(0.75);
    expect(nearness(1)).toBe(0);
    expect(nearness(2.5)).toBe(0);
  });

  it("is full on a pack and dips between two", () => {
    expect(beamLevel(0)).toBe(1);
    expect(beamLevel(3)).toBe(1);
    expect(beamLevel(1.5)).toBeCloseTo(0.55);
    expect(beamLevel(0.9)).toBeGreaterThan(0.9);
  });
});

// Ticket 59: the server draws the carousel before any width is measured, so a slot is written in `--step` units (the CSS
// works the step out from the window and the case), the same string whether React renders it or the spring paints it.
describe("slotCss", () => {
  it("puts the chosen pack in the middle at full size, its neighbours a step away, turned and smaller", () => {
    expect(slotCss(0)).toEqual({
      transform: "translate3d(calc(var(--step) * 0), 0, 0) scale(1) rotateY(0deg)",
      opacity: 1,
      zIndex: 100,
      visibility: "visible",
      near: "1.000",
    });
    expect(slotCss(1)).toEqual({
      transform: "translate3d(calc(var(--step) * 1), 0, 0) scale(0.76) rotateY(-34deg)",
      opacity: 0.7,
      zIndex: 90,
      visibility: "visible",
      near: "0.000",
    });
    expect(slotCss(-1).transform).toBe(
      "translate3d(calc(var(--step) * -1), 0, 0) scale(0.76) rotateY(34deg)",
    );
  });

  it("packs further out close up and fade, and are gone past 2.6", () => {
    expect(slotCss(2).transform).toBe(
      "translate3d(calc(var(--step) * 1.55), 0, 0) scale(0.64) rotateY(-47.6deg)",
    );
    expect(slotCss(3)).toMatchObject({ opacity: 0, visibility: "hidden" });
  });
});
