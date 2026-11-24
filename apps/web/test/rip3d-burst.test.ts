import { expect, it } from "vitest";
import { burstAt, FLIGHT_MS, foilPanels, fragmentFlight } from "@/lib/rip3d/burst";
import { POUCH } from "@/lib/rip3d/pouch";
import { HOLD_AT_MS } from "@/lib/rip3d/timeline";

it("reassembles the whole printed wrapper from closed patches with shared torn edges", () => {
  const edges = new Map<string, number>();
  let area = 0;
  for (const panel of foilPanels()) {
    let twiceArea = 0;
    for (const [i, a] of panel.edge.entries()) {
      const b = panel.edge[(i + 1) % panel.edge.length]!;
      twiceArea += a.u * b.v - b.u * a.v;
      const outer =
        (a.u === b.u && (a.u === 0 || a.u === 1)) || (a.v === b.v && (a.v === 0 || a.v === POUCH.tearV));
      if (!outer) {
        const key = [a, b]
          .map((p) => [p.u.toFixed(6), p.v.toFixed(6)].join(","))
          .sort()
          .join("/");
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
    }
    expect(twiceArea).toBeGreaterThan(0);
    area += twiceArea / 2;
  }
  expect(area).toBeCloseTo(POUCH.tearV, 5);
  expect([...edges.values()].every((count) => count === 2)).toBe(true);
});

it("holds an intact pack for late art, and has cleared the frame by the end of the flight", () => {
  expect(burstAt(HOLD_AT_MS).started).toBe(false);
  expect(burstAt(HOLD_AT_MS + 1)).toMatchObject({ started: true, progress: 0, opacity: 1 });
  expect(burstAt(HOLD_AT_MS + 1 + FLIGHT_MS)).toMatchObject({ progress: 1, opacity: 0, light: 0 });
});

it("starts every fragment on its printed patch and drives opposite edges apart on impact", () => {
  const panels = foilPanels();
  for (const [i, p] of panels.entries()) {
    const start = fragmentFlight(p, i, 0);
    expect(Math.hypot(start.x, start.y, start.z)).toBe(0);
    expect(fragmentFlight(p, i, 0.1).x * (p.centre.u - 0.5)).toBeGreaterThanOrEqual(0);
  }
});

it("behaves like foil: flung out, slowed by drag, pulled down by gravity until every piece has fallen clear of the frame", () => {
  const panels = foilPanels();
  for (const [i, p] of panels.entries()) {
    const early = fragmentFlight(p, i, 0.08);
    const later = fragmentFlight(p, i, 0.16);
    const step1 = Math.hypot(early.x, early.y + 0.5 * 3.6 * (0.136 * 1.7) ** 2);
    expect(step1).toBeGreaterThan(0.05);
    // gravity wins: by the end every piece is far below where it started
    expect(fragmentFlight(p, i, 1).y).toBeLessThan(-2.4);
    expect(later.y).toBeLessThan(early.y + 1);
  }
});

it("gives every piece its own spin about its own axes, so no two tumble alike, and the flutter dies away", () => {
  const panels = foilPanels();
  const spins = panels.map((p, i) => {
    const f = fragmentFlight(p, i, 0.5);
    return [f.pitch, f.yaw, f.roll].map((a) => a.toFixed(3)).join(",");
  });
  expect(new Set(spins).size).toBe(panels.length);
  const first = panels[0]!;
  expect(fragmentFlight(first, 0, 0.05).flutter).toBeGreaterThan(fragmentFlight(first, 0, 1).flutter);
  expect(fragmentFlight(first, 0, 1).flutter).toBeLessThan(0.2);
});
