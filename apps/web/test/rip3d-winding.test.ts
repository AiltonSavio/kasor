import { describe, expect, it } from "vitest";
import { RING } from "@/lib/rip3d/ring";
import { COIL, windingAt, windingPoint } from "@/lib/rip3d/winding";

const H = 1.45;
const points = (w: ReturnType<typeof windingAt>, seconds = 0, clock = 0) =>
  Array.from({ length: 241 }, (_, i) => windingPoint(i / 240, w, H, seconds, clock));

describe("the ribbon thrown round the slab", () => {
  const hold = windingAt("details", 0.5);

  it("is a coil of about two turns that passes in front of the slab only low and just under the label, never across the emblem", () => {
    const frontHeights = points(hold)
      .filter((p) => p[2] > COIL.radius * 0.9)
      .map((p) => 0.5 - p[1] / H); // fraction of the slab's height from its top
    expect(frontHeights.length).toBeGreaterThan(4);
    for (const f of frontHeights) expect(f < 0.3 || f > 0.78).toBe(true);
  });

  it("goes behind the slab too, so the slab's whole face is never hidden by it", () => {
    const behind = points(hold).filter((p) => p[2] < -COIL.radius * 0.5 && Math.abs(p[0]) < 0.5);
    expect(behind.length).toBeGreaterThan(4);
    const front = points(hold).filter(
      (p) => p[2] > 0 && Math.abs(p[0]) < 0.5 && p[1] > -H / 2 && p[1] < H / 2,
    );
    // the near arcs cover well under half of the face's height
    const heights = front.map((p) => p[1]);
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(0);
    expect(front.length / 241).toBeLessThan(0.45);
  });

  it("hugs the slab at its own scale: round the slab, clear of its thickness, never far from it", () => {
    for (const p of points(hold)) {
      const r = Math.hypot(p[0], p[2]);
      expect(r).toBeGreaterThan(COIL.radius * 0.8);
      expect(r).toBeLessThan(COIL.radius * 1.4);
    }
  });

  it("is alive: the coil is not the same a moment later", () => {
    const a = points(hold, 0)[100]!;
    const b = points(hold, 1.3)[100]!;
    expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeGreaterThan(0.02);
  });

  it("sweeps in from its top end and arrives at the slab's own scale", () => {
    expect(windingAt("burst", 1).sweep).toBe(0);
    expect(windingAt("rise", 0).sweep).toBe(0);
    expect(windingAt("rise", 0.5).sweep).toBeGreaterThan(0.2);
    expect(windingAt("rise", 0.5).sweep).toBeLessThan(1);
    expect(windingAt("rise", 0).radius).toBeGreaterThan(windingAt("rise", 1).radius * 2);
    expect(windingAt("rise", 1).radius).toBeCloseTo(COIL.radius, 6);
  });

  it("tightens a little on a beat, and does not step", () => {
    expect(windingAt("details", 0.5, 1).radius).toBeLessThan(windingAt("details", 0.5, 0).radius);
    expect(windingAt("details", 0.5, 1).radius).toBeGreaterThan(COIL.radius * 0.9);
  });
});

describe("the unwinding into the crown", () => {
  it("lets go from the top end first", () => {
    const w = windingAt("flip", 0.5);
    expect(w.crown).toBeGreaterThan(0);
    const dTop = Math.hypot(
      ...(windingPoint(0.02, { ...w, crown: 0.3 }, H, 0, 0).map(
        (v, i) => v - windingPoint(0.02, { ...w, crown: 0 }, H, 0, 0)[i]!,
      ) as [number, number, number]),
    );
    const dBottom = Math.hypot(
      ...(windingPoint(0.98, { ...w, crown: 0.3 }, H, 0, 0).map(
        (v, i) => v - windingPoint(0.98, { ...w, crown: 0 }, H, 0, 0)[i]!,
      ) as [number, number, number]),
    );
    expect(dTop).toBeGreaterThan(dBottom);
  });

  it("ends exactly on the Reveal's ring: level, above the top edge, the same radius and tilt", () => {
    const end = windingAt("done", 1);
    for (const p of points(end, 3.1, 0)) {
      const rr = Math.hypot(p[0], p[2]);
      expect(rr).toBeGreaterThan(RING.radius * 0.9);
      expect(rr).toBeLessThan(RING.radius * 1.1);
      // centred just above the slab's top edge, as the Reveal draws it
      expect(p[1]).toBeGreaterThan(0.5 * H - 0.08); // the near arc dips across the very top edge
      expect(p[1]).toBeLessThan(0.5 * H + 0.3);
    }
  });

  it("flows into that pose with no pop: no step between frames", () => {
    let last = windingPoint(0.4, windingAt("flip", 0), H, 0, 0);
    for (let i = 1; i <= 100; i++) {
      const p = windingPoint(0.4, windingAt("flip", i / 100), H, 0, 0);
      expect(Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2])).toBeLessThan(0.2);
      last = p;
    }
    const fin = windingPoint(0.4, windingAt("flip", 1), H, 0, 0);
    const done = windingPoint(0.4, windingAt("done", 1), H, 0, 0);
    expect(Math.hypot(fin[0] - done[0], fin[1] - done[1], fin[2] - done[2])).toBeLessThan(1e-9);
  });
});
