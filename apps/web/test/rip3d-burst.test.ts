import { expect, it } from "vitest";
import { burstAt, foilPanels, fragmentFlight } from "@/lib/rip3d/burst";
import { POUCH } from "@/lib/rip3d/pouch";
import { HOLD_AT_MS, SLAB_STARTS_MS } from "@/lib/rip3d/timeline";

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

it("holds an intact pack for late art and clears the burst before the slab rises", () => {
  expect(burstAt(HOLD_AT_MS).started).toBe(false);
  expect(burstAt(HOLD_AT_MS + 1)).toMatchObject({ started: true, progress: 0, opacity: 1 });
  expect(burstAt(SLAB_STARTS_MS - 100)).toMatchObject({ progress: 1, opacity: 0, light: 0 });
});

it("starts every fragment on its printed patch and drives opposite edges apart on impact", () => {
  const panels = foilPanels();
  for (const [i, p] of panels.entries()) {
    const start = fragmentFlight(p, i, 0);
    expect(Math.hypot(start.x, start.y, start.z)).toBe(0);
    expect(fragmentFlight(p, i, 0.15).x * (p.centre.u - 0.5)).toBeGreaterThanOrEqual(0);
  }
});
