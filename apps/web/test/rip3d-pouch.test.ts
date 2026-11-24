import { describe, expect, it } from "vitest";
import { POUCH, pouchVertex, recoilAt, restState, stripFall, stripPositions } from "@/lib/rip3d/pouch";

const at = (u: number, v: number, s: ReturnType<typeof restState>, sigma: 1 | -1 = 1) => {
  const out = new Float32Array(3);
  pouchVertex(u, v, sigma, s, out, 0);
  return { x: out[0] ?? 0, y: out[1] ?? 0, z: out[2] ?? 0 };
};

describe("the pouch is soft", () => {
  it("breathes at rest: the same vertex is not in the same place a moment later", () => {
    const a = at(0.5, 0.5, restState(0));
    const b = at(0.5, 0.5, restState(1.0));
    expect(Math.abs(a.z - b.z)).toBeGreaterThan(0.002);
  });

  it("holds still when told not to breathe", () => {
    const calm = { ...restState(0), breathe: 0 };
    expect(at(0.5, 0.5, calm).z).toBeCloseTo(at(0.5, 0.5, { ...calm, t: 3 }).z, 6);
  });

  it("dents toward a finger: the front sheet goes in under it, and not far away", () => {
    const rest = at(0.5, 0.5, restState(0));
    const pressed = at(0.5, 0.5, { ...restState(0), finger: { u: 0.5, v: 0.5, press: 1 } });
    const far = at(0.9, 0.2, { ...restState(0), finger: { u: 0.5, v: 0.5, press: 1 } });
    expect(pressed.z).toBeLessThan(rest.z - 0.03);
    expect(far.z).toBeCloseTo(at(0.9, 0.2, restState(0)).z, 3);
  });
});

describe("the seal splits at the finger", () => {
  const torn = { ...restState(0), breathe: 0, side: "left" as const, front: 0.5 };
  const top = POUCH.tearV;

  it("gapes behind the front and stays closed ahead of it", () => {
    const behind = at(0.1, top - 0.01, torn);
    const ahead = at(0.9, top - 0.01, torn);
    const frontSheet = (p: { z: number }) => p.z;
    const backBehind = at(0.1, top - 0.01, torn, -1);
    expect(frontSheet(behind) - backBehind.z).toBeGreaterThan(0.1);
    const backAhead = at(0.9, top - 0.01, torn, -1);
    expect(frontSheet(ahead) - backAhead.z).toBeLessThan(0.03);
  });

  it("gapes more the further the front has travelled", () => {
    const gap = (front: number) => {
      const s = { ...torn, front };
      return at(0.1, top - 0.01, s).z - at(0.1, top - 0.01, s, -1).z;
    };
    expect(gap(0.9)).toBeGreaterThanOrEqual(gap(0.3));
    expect(gap(0.3)).toBeGreaterThan(gap(0.05));
  });

  it("starts from the right corner when the swipe did", () => {
    const right = { ...torn, side: "right" as const };
    const gapAt = (u: number) => at(u, top - 0.01, right).z - at(u, top - 0.01, right, -1).z;
    expect(gapAt(0.9)).toBeGreaterThan(gapAt(0.1) + 0.05);
  });

  it("recoils: the mouth swings and settles", () => {
    expect(recoilAt(0)).toBe(0);
    expect(Math.abs(recoilAt(90))).toBeGreaterThan(0.1);
    expect(Math.abs(recoilAt(2500))).toBeLessThan(0.01);
  });
});

describe("the ribbon's grip", () => {
  it("draws the pack in and up as it tightens", () => {
    const rest = at(0.9, 0.9, { ...restState(0), breathe: 0 });
    const gripped = at(0.9, 0.9, { ...restState(0), breathe: 0, squeeze: 1 });
    expect(gripped.x).toBeLessThan(rest.x - 0.05);
    expect(gripped.y).toBeGreaterThan(rest.y);
  });
});

describe("the foil creases into the band", () => {
  const foil = { ...restState(), front: 1, breathe: 0, squeeze: 1 };
  it("brings the cut and crimped edges together and keeps the foil broad across the band", () => {
    const folded = { ...foil, fold: 1 };
    for (const u of [0.12, 0.5, 0.88]) {
      for (const v of [0.02, 0.3, 0.6, POUCH.tearV]) {
        expect(Math.abs(at(u, v, folded).y)).toBeLessThan(0.025);
      }
    }
    expect(at(0.88, 0.5, folded).x - at(0.12, 0.5, folded).x).toBeGreaterThan(0.6);
  });

  it("folds material back over a neighbouring row before the last turn closes", () => {
    const creased = { ...foil, fold: 0.65 };
    const heights = Array.from({ length: 35 }, (_, i) => at(0.55, (i + 3) / 44, creased).y);
    expect(heights.some((y, i) => i > 0 && y < heights[i - 1]! - 0.004)).toBe(true);
  });

  it("buckles the printed surface in depth between the creases", () => {
    const samples = [0.2, 0.27, 0.34, 0.41, 0.48].map(
      (v) => at(0.5, v, { ...foil, fold: 0.6 }).z - at(0.5, v, foil).z,
    );
    expect(Math.max(...samples) - Math.min(...samples)).toBeGreaterThan(0.1);
  });
});

describe("the strip", () => {
  const cols = 56;
  const rows = 4;
  const col = (out: Float32Array, c: number, r = 2) => ({
    x: out[(r * (cols + 1) + c) * 3] ?? 0,
    y: out[(r * (cols + 1) + c) * 3 + 1] ?? 0,
    z: out[(r * (cols + 1) + c) * 3 + 2] ?? 0,
  });

  it("is flat while sealed, and flat ahead of the front", () => {
    const out = new Float32Array((cols + 1) * (rows + 1) * 3);
    stripPositions(cols, rows, "left", 0.5, 0, out);
    expect(col(out, 50).z).toBe(0);
    stripPositions(cols, rows, "left", 0, 0, out);
    expect(col(out, 10).z).toBe(0);
  });

  it("lifts and curls away behind the front, toward the viewer", () => {
    const out = new Float32Array((cols + 1) * (rows + 1) * 3);
    stripPositions(cols, rows, "left", 0.6, 0, out);
    expect(col(out, 4).z).toBeGreaterThan(0.1);
    expect(col(out, 4).y).toBeGreaterThan(col(out, 50).y);
  });

  it("is free at the end: it drops, turning, and fades", () => {
    expect(stripFall(0).opacity).toBe(1);
    expect(stripFall(800).y).toBeLessThan(-0.5);
    expect(stripFall(1500).opacity).toBe(0);
  });
});
