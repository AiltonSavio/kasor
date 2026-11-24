import { describe, expect, it } from "vitest";
import { buildSheet, PACK_HEIGHT, PACK_WIDTH, packDepth, peelStrip, TEAR_V } from "@/lib/rip3d/pack-shape";

describe("packDepth", () => {
  it("is flat at the side edges and on the crimped seals", () => {
    expect(packDepth(0, 0.5)).toBe(0);
    expect(packDepth(1, 0.5)).toBe(0);
    expect(packDepth(0.5, 0.02)).toBe(0);
    expect(packDepth(0.5, 0.98)).toBe(0);
  });

  it("bulges most in the middle", () => {
    expect(packDepth(0.5, 0.5)).toBeGreaterThan(packDepth(0.2, 0.5));
    expect(packDepth(0.5, 0.5)).toBeGreaterThan(packDepth(0.5, 0.15));
    expect(packDepth(0.5, 0.5)).toBeGreaterThan(0.05);
  });
});

describe("buildSheet", () => {
  const body = buildSheet({ side: "front", vFrom: 0, vTo: TEAR_V, cols: 12, rows: 20 });
  const strip = buildSheet({ side: "front", vFrom: TEAR_V, vTo: 1, cols: 12, rows: 3 });

  it("makes a grid of vertices with two triangles per cell", () => {
    expect(body.positions.length).toBe(13 * 21 * 3);
    expect(body.uvs.length).toBe(13 * 21 * 2);
    expect(body.indices.length).toBe(12 * 20 * 6);
  });

  it("spans the pack and bulges toward the viewer on the front", () => {
    const xs = [],
      ys = [],
      zs = [];
    for (let i = 0; i < body.positions.length; i += 3) {
      xs.push(body.positions[i]!);
      ys.push(body.positions[i + 1]!);
      zs.push(body.positions[i + 2]!);
    }
    expect(Math.min(...xs)).toBeCloseTo(-PACK_WIDTH / 2);
    expect(Math.max(...xs)).toBeCloseTo(PACK_WIDTH / 2);
    expect(Math.min(...ys)).toBeCloseTo(-PACK_HEIGHT / 2);
    expect(Math.max(...ys)).toBeCloseTo((TEAR_V - 0.5) * PACK_HEIGHT);
    expect(Math.min(...zs)).toBeGreaterThanOrEqual(0);
  });

  it("bulges away from the viewer on the back and mirrors its picture", () => {
    const back = buildSheet({ side: "back", vFrom: 0, vTo: TEAR_V, cols: 12, rows: 20 });
    for (let i = 2; i < back.positions.length; i += 3) expect(back.positions[i]!).toBeLessThanOrEqual(0);
    expect(back.uvs[0]).toBe(1);
    expect(body.uvs[0]).toBe(0);
  });

  it("joins the body and the strip along the tear line", () => {
    const lastRow = body.positions.slice(-13 * 3);
    const firstRow = strip.positions.slice(0, 13 * 3);
    expect(Array.from(firstRow)).toEqual(Array.from(lastRow));
  });
});

describe("peelStrip", () => {
  const strip = buildSheet({ side: "front", vFrom: TEAR_V, vTo: 1, cols: 20, rows: 4 });

  it("leaves the strip alone when nothing is traced", () => {
    expect(Array.from(peelStrip(strip, 0.5, 0.5))).toEqual(Array.from(strip.positions));
  });

  it("lifts the traced part toward the viewer and leaves the rest", () => {
    const peeled = peelStrip(strip, 0, 0.5);
    const top = (u: number) => (4 * 21 + Math.round(u * 20)) * 3;
    expect(peeled[top(0.25) + 2]!).toBeGreaterThan(strip.positions[top(0.25) + 2]! + 0.03);
    expect(peeled[top(0.25) + 1]!).toBeLessThan(strip.positions[top(0.25) + 1]!);
    expect(peeled[top(0.9) + 2]!).toBeCloseTo(strip.positions[top(0.9) + 2]!);
    expect(peeled[top(0.9) + 1]!).toBeCloseTo(strip.positions[top(0.9) + 1]!);
  });

  it("writes into the array it is given, so a frame need not allocate", () => {
    const out = new Float32Array(strip.positions.length).fill(9);
    expect(peelStrip(strip, 0, 0.5, out)).toBe(out);
    expect(Array.from(out)).toEqual(Array.from(peelStrip(strip, 0, 0.5)));
  });

  it("keeps the tear line itself in place", () => {
    const peeled = peelStrip(strip, 0, 1);
    for (let i = 0; i < 21 * 3; i++) expect(peeled[i]!).toBeCloseTo(strip.positions[i]!);
  });
});
