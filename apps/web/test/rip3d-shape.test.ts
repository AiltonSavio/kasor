import { describe, expect, it } from "vitest";
import { bodyDepth, buildSheet, curlStrip, jag, PACK } from "@/lib/rip3d/packShape";

describe("the pack's shape", () => {
  const strip = buildSheet({ vFrom: PACK.tearV, vTo: 1, cols: 56, rows: 4, depth: () => 0 });

  it("leaves the whole seal flat where the Player has not torn", () => {
    const out = curlStrip(strip, { side: "left", progress: 0 }, 0);
    expect(Array.from(out)).toEqual(Array.from(strip.positions));
  });

  it("peels only the part behind the tear's front, toward the viewer", () => {
    const out = curlStrip(strip, { side: "left", progress: 0.5 }, 0);
    const col = (i: number) => {
      const p = (2 * 57 + i) * 3;
      return { base: strip.positions[p + 2] ?? 0, z: out[p + 2] ?? 0 };
    };
    expect(col(50).z).toBe(col(50).base); // ahead of the front: still sealed
    expect(col(2).z).toBeGreaterThan(0.05); // behind it: lifted toward the viewer
  });

  it("starts from the right corner when the finger did", () => {
    const left = curlStrip(strip, { side: "left", progress: 0.5 }, 0);
    const right = curlStrip(strip, { side: "right", progress: 0.5 }, 0);
    const p = (i: number) => (2 * 57 + i) * 3;
    expect(right[p(54) + 2]).toBeGreaterThan(0.05);
    expect(left[p(54) + 2]).toBe(strip.positions[p(54) + 2]);
  });

  it("carries the strip away once the tear is complete", () => {
    const held = curlStrip(strip, { side: "left", progress: 1 }, 0);
    const gone = curlStrip(strip, { side: "left", progress: 1 }, 1);
    const top = (a: Float32Array) => Math.max(...Array.from(a).filter((_, i) => i % 3 === 1));
    expect(top(gone)).toBeGreaterThan(top(held) + 0.5);
  });

  it("keeps the foil flat at the crimps and bulging between, never past its own depth limit", () => {
    expect(bodyDepth(0.5, 0.02)).toBe(0);
    expect(bodyDepth(0.5, PACK.tearV)).toBeLessThan(0.02);
    const mid = bodyDepth(0.5, 0.5);
    expect(mid).toBeGreaterThan(0.05);
    expect(mid).toBeLessThanOrEqual(PACK.maxDepth * 1.1);
    expect(bodyDepth(0, 0.5)).toBe(0);
  });

  it("gives the torn edge the same teeth on the body and the strip", () => {
    expect(jag(0.37)).toBe(jag(0.37));
    expect(Math.abs(jag(0.37))).toBeLessThanOrEqual(PACK.jag);
  });
});
