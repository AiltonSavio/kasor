import { describe, expect, it } from "vitest";
import {
  backdropLevel,
  closeThreshold,
  FLICK_VELOCITY,
  releaseCloses,
  sheetOffset,
} from "../src/lib/sheetDrag";

describe("a bottom sheet's drag", () => {
  it("follows the finger 1:1 down and at half, to at most 40 px, above its resting place", () => {
    expect(sheetOffset(60)).toBe(60);
    expect(sheetOffset(-20)).toBe(-10);
    expect(sheetOffset(-200)).toBe(-40);
  });

  it("closes past 40% of its height", () => {
    expect(closeThreshold(300)).toBe(120);
    expect(releaseCloses(121, 0, 300)).toBe(true);
    expect(releaseCloses(119, 0, 300)).toBe(false);
  });

  it("closes on a flick faster than 0.11 px/ms but not a tiny or slow one", () => {
    expect(releaseCloses(50, FLICK_VELOCITY + 0.01, 300)).toBe(true);
    expect(releaseCloses(50, FLICK_VELOCITY - 0.01, 300)).toBe(false);
    expect(releaseCloses(20, 2, 300)).toBe(false);
  });

  it("dims the page less as the sheet is dragged away", () => {
    expect(backdropLevel(0, 300)).toBe(1);
    expect(backdropLevel(150, 300)).toBe(0.5);
    expect(backdropLevel(400, 300)).toBe(0);
    expect(backdropLevel(-30, 300)).toBe(1);
  });
});
