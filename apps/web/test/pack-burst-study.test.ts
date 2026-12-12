import { expect, it } from "vitest";
import { openings, pose } from "@/app/dev/rip3d/choreography";
import { BURST_MS, FIRST_DETAIL_MS, SETTLE_MS } from "@/lib/rip3d/timeline";

it.each(openings)("%s follows the swipe, holds the Card, then hands off at the original pose", (mode) => {
  const at = (ms: number) => pose(mode, ms, 1, 1);
  expect(pose(mode, 0, 0, 1).roll).toBe(0);
  expect(pose(mode, 0, 0.6, -1).roll).toBeCloseTo(-pose(mode, 0, 0.6, 1).roll);
  expect(Math.abs(pose(mode, 0, 0.6, 1).roll)).toBeGreaterThan(0.04);
  expect(at(BURST_MS - 1).release).toBe(0);
  expect(at(BURST_MS + 320).release).toBeGreaterThan(0.2);
  expect(at(SETTLE_MS).card).toEqual({ x: 0, y: -0.2, z: 0.5, width: 0.88, pitch: 0, yaw: 0, roll: 0 });
  expect(at(FIRST_DETAIL_MS).effects).toBe(0);
});

it("changes the Pack's motion through the wind-up, before anything flies away", () => {
  for (const ms of [350, 900, 1500, 2050]) {
    const poses = openings.map((mode) => pose(mode, ms, 1, 1));
    for (const [i, a] of poses.entries())
      for (const b of poses.slice(i + 1)) {
        expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z, a.yaw - b.yaw, a.roll - b.roll)).toBeGreaterThan(
          0.2,
        );
      }
  }
});

it("keeps the Helix Card behind the spiral until the bottom seam clears", () => {
  // At the midpoint the lower foil still covers the Card. Its glass should not cut through.
  for (const side of [-1, 1]) {
    for (let ms = BURST_MS; ms <= BURST_MS + 420; ms += 30) {
      const { card, z } = pose("helix", ms, 1, side);
      const nearest =
        card.z +
        card.width * (0.5 * Math.abs(Math.sin(card.yaw)) + 0.8 * Math.abs(Math.sin(card.pitch)) + 0.06);
      expect(nearest).toBeLessThan(z - 0.15);
    }
  }
});
