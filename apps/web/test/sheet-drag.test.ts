import { describe, expect, it } from "vitest";
import { closeThreshold, releaseCloses, sheetOffset } from "../src/lib/sheetDrag";

describe("a bottom sheet's drag", () => {
  it("follows the finger down and never rises above its resting place", () => {
    expect(sheetOffset(60)).toBe(60);
    expect(sheetOffset(-40)).toBe(0);
  });

  it("closes past a third of its height, between 80 and 160 px", () => {
    expect(closeThreshold(150)).toBe(80);
    expect(closeThreshold(360)).toBe(120);
    expect(closeThreshold(900)).toBe(160);
  });

  it("closes on a long drag and snaps back on a short slow one", () => {
    expect(releaseCloses(130, 0.1, 360)).toBe(true);
    expect(releaseCloses(119, 0.1, 360)).toBe(false);
    expect(releaseCloses(10, 0, 360)).toBe(false);
  });

  it("closes on a short quick flick down but not a tiny one", () => {
    expect(releaseCloses(50, 0.9, 360)).toBe(true);
    expect(releaseCloses(20, 2, 360)).toBe(false);
    expect(releaseCloses(50, 0.3, 360)).toBe(false);
  });
});
