import { describe, expect, it } from "vitest";
import { RIBBON_PATH } from "@/lib/ribbonPath";
import { RIBBON_TIMES, ribbonMotion, ribbonOnScreen, ribbonSamples, spinRate } from "@/lib/rip3d/ribbon";

describe("the ticker ribbon the Reveal draws", () => {
  it("starts where the Reveal's path starts and ends where it ends", () => {
    expect(RIBBON_PATH.startsWith("M44 124")).toBe(true);
    const pts = ribbonSamples(60);
    expect(pts).toHaveLength(61);
    expect(pts[0]?.x).toBeCloseTo(44, 3);
    expect(pts[0]?.y).toBeCloseTo(124, 3);
    expect(pts[60]?.x).toBeCloseTo(470, 3);
    expect(pts[60]?.y).toBeCloseTo(54, 3);
  });

  it("spaces its points evenly along the band, so the text on it is not stretched", () => {
    const pts = ribbonSamples(80);
    const steps = pts.slice(1).map((p, i) => Math.hypot(p.x - (pts[i]?.x ?? 0), p.y - (pts[i]?.y ?? 0)));
    expect(Math.max(...steps) / Math.min(...steps)).toBeLessThan(1.08);
  });

  it("lands on the pixels where the Reveal's svg puts it", () => {
    const rect = { left: -12, top: 20, width: 429 }; // the page draws it 110% wide, from -3%
    const { points, halfWidth } = ribbonOnScreen(rect, 40);
    const scale = 429 / 400;
    expect(points[0]?.x).toBeCloseTo(-12 + 44 * scale, 3);
    expect(points[0]?.y).toBeCloseTo(20 + 124 * scale, 3);
    expect(halfWidth).toBeCloseTo(15 * scale, 6);
  });
});

describe("the ribbon's motion", () => {
  it("is not there at the tear and fully there once it has swept in", () => {
    expect(ribbonMotion(0).alpha).toBe(0);
    expect(ribbonMotion(RIBBON_TIMES.appearTo).alpha).toBe(1);
  });

  it("tightens round the pack while the light builds, then opens out in the burst", () => {
    expect(ribbonMotion(RIBBON_TIMES.windTo).radius).toBeLessThan(ribbonMotion(RIBBON_TIMES.appearTo).radius);
    expect(ribbonMotion(RIBBON_TIMES.burstTo).radius).toBeGreaterThan(
      ribbonMotion(RIBBON_TIMES.windTo).radius,
    );
  });

  it("winds more turns as it tightens and spins faster as the light builds", () => {
    expect(ribbonMotion(RIBBON_TIMES.windTo).turns).toBeGreaterThan(
      ribbonMotion(RIBBON_TIMES.windFrom).turns,
    );
    expect(spinRate(RIBBON_TIMES.windTo)).toBeGreaterThan(spinRate(RIBBON_TIMES.windFrom));
  });

  it("passes behind the slab's place once the burst is over, and not before", () => {
    expect(ribbonMotion(RIBBON_TIMES.windTo).behind).toBe(0);
    expect(ribbonMotion(RIBBON_TIMES.burstTo + 400).behind).toBe(1);
  });

  it("stays coiled until the burst is over and lies exactly flat at the end", () => {
    expect(ribbonMotion(RIBBON_TIMES.flatFrom).flat).toBe(0);
    expect(ribbonMotion(RIBBON_TIMES.flatTo).flat).toBe(1);
    expect(ribbonMotion(RIBBON_TIMES.flatTo + 5000).flat).toBe(1);
  });
});
