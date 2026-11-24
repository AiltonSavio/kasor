import { describe, expect, it } from "vitest";
import { RING } from "@/lib/rip3d/ring";
import { scheduleFor } from "@/lib/rip3d/timeline";
import { COIL, departed, LEAD, ribbonVerts, WRAP_MS, WRAP_START_MS, windingAt } from "@/lib/rip3d/winding";

const H = 1.45;
const marks = (() => {
  const p = scheduleFor(3);
  return {
    flipStartMs: p.find((m) => m.phase === "flip")!.startMs,
    doneStartMs: p.find((m) => m.phase === "done")!.startMs,
  };
})();
const at = (e: number, n = 200) => ribbonVerts(windingAt(e, marks), H, e, 32, n);
const REST = WRAP_START_MS + WRAP_MS + 300;
const dist = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

describe("the wrap: the ribbon's leading end lays the band down round the slab", () => {
  it("is nothing before it starts, brought in from outside, and carried round turn after turn to the coil's end", () => {
    expect(windingAt(WRAP_START_MS - 1, marks).head).toBe(-LEAD);
    const heads = [0.2, 0.4, 0.6, 0.8, 1].map((f) => windingAt(WRAP_START_MS + f * WRAP_MS, marks).head);
    for (let i = 1; i < heads.length; i++) expect(heads[i]!).toBeGreaterThan(heads[i - 1]!);
    expect(windingAt(WRAP_START_MS + WRAP_MS, marks).head).toBe(1);
    // the band never changes size: it is the coil's own radius all through the wrap
    for (const f of [0.3, 0.6, 1]) {
      for (const p of at(WRAP_START_MS + f * WRAP_MS).points.filter((_, i) => i > 60)) {
        const r = Math.hypot(p[0], p[2]);
        expect(r).toBeLessThan(COIL.radius * 1.5);
      }
    }
  });

  it("eases in and out: it starts and stops gently", () => {
    const speed = (e: number) => windingAt(e + 16, marks).head - windingAt(e, marks).head;
    expect(speed(WRAP_START_MS + 16)).toBeLessThan(speed(WRAP_START_MS + WRAP_MS / 2) / 4);
    expect(speed(WRAP_START_MS + WRAP_MS - 32)).toBeLessThan(speed(WRAP_START_MS + WRAP_MS / 2) / 4);
  });
});

describe("the rest: it does not sway, wobble or tighten", () => {
  it("holds its shape exactly while the details land, apart from the prices flowing along it", () => {
    const a = at(REST + 100);
    const b = at(REST + 1000);
    for (let i = 0; i < a.points.length; i++) expect(dist(a.points[i]!, b.points[i]!)).toBeLessThan(1e-9);
    // the prices do flow
    expect(b.uv[50]!).not.toBeCloseTo(a.uv[50]!, 3);
  });

  it("passes in front of the slab only low and just under the label, never across the emblem, and never hides the whole face", () => {
    const v = at(REST);
    const front = v.points.filter((p) => p[2] > COIL.radius * 0.9).map((p) => 0.5 - p[1] / H);
    expect(front.length).toBeGreaterThan(4);
    for (const f of front) expect(f < 0.3 || f > 0.78).toBe(true);
    const faceFront = v.points.filter((p) => p[2] > 0 && Math.abs(p[0]) < 0.5 && Math.abs(p[1]) < H / 2);
    expect(faceFront.length / v.points.length).toBeLessThan(0.45);
  });
});

describe("smooth motion: no jitter at any point of the ribbon", () => {
  it("has a bounded second difference, and a bounded change of it, at every vertex through the wrap, the rest, the unspooling and the landing", () => {
    const dt = 16;
    let worst = 0;
    let jerk = 0;
    let lastSecond: number[] | undefined;
    for (let e = WRAP_START_MS - 100; e < marks.doneStartMs + 200; e += dt) {
      const a = at(e - dt, 60).points;
      const b = at(e, 60).points;
      const c = at(e + dt, 60).points;
      const second = b.map((_, i) =>
        Math.hypot(
          a[i]![0] - 2 * b[i]![0] + c[i]![0],
          a[i]![1] - 2 * b[i]![1] + c[i]![1],
          a[i]![2] - 2 * b[i]![2] + c[i]![2],
        ),
      );
      worst = Math.max(worst, ...second);
      if (lastSecond) jerk = Math.max(jerk, ...second.map((v, i) => Math.abs(v - lastSecond![i]!)));
      lastSecond = second;
    }
    // slab widths per frame squared: a ribbon carried round at a steady pace turns about 0.1; anything twitchy is far above
    expect(worst).toBeLessThan(0.12);
    expect(jerk).toBeLessThan(0.06);
  });
});

describe("the unspooling into the crown", () => {
  const { flipStartMs, doneStartMs } = marks;

  it("lets go from the free end first and the lowest turn last, in order", () => {
    const w = windingAt(flipStartMs - 300, marks);
    expect(departed(0.05, w.release)).toBeGreaterThan(departed(0.5, w.release));
    expect(departed(0.5, w.release)).toBeGreaterThanOrEqual(departed(0.95, w.release));
    let order = 0;
    for (const u of [0.1, 0.35, 0.6, 0.85, 1]) {
      let e = flipStartMs - 900;
      while (e < flipStartMs + 600 && departed(u, windingAt(e, marks).release) < 0.5) e += 8;
      expect(e).toBeGreaterThanOrEqual(order);
      order = e;
    }
  });

  it("starts just before the turn, and the card is clear before the face has turned", () => {
    expect(windingAt(flipStartMs - 1000, marks).release).toBe(0);
    expect(windingAt(flipStartMs - 200, marks).release).toBeGreaterThan(0);
    // by the middle of the turn (about 0.4 of the flip) every turn has left the card
    expect(windingAt(flipStartMs + 0.4 * 1300, marks).release).toBeGreaterThan(0.97);
    const clear = at(flipStartMs + 0.45 * 1300).points;
    for (const p of clear) expect(p[1]).toBeGreaterThan(0.5 * H - 0.35);
  });

  it("settles with one gentle overshoot and ends exactly on the Reveal's ring", () => {
    let peak = 0;
    for (let e = flipStartMs; e <= doneStartMs; e += 10) peak = Math.max(peak, windingAt(e, marks).settle);
    expect(peak).toBeGreaterThan(1.005);
    expect(peak).toBeLessThan(1.12);
    expect(windingAt(doneStartMs, marks).settle).toBe(1);
    const end = at(doneStartMs + 200).points;
    for (const p of end) {
      const r = Math.hypot(p[0], p[2]);
      expect(r).toBeGreaterThan(RING.radius * 0.9);
      expect(r).toBeLessThan(RING.radius * 1.1);
      expect(p[1]).toBeGreaterThan(0.5 * H - 0.08);
      expect(p[1]).toBeLessThan(0.5 * H + 0.3);
    }
  });
});
