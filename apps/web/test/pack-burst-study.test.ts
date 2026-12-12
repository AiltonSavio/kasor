import { expect, it } from "vitest";
import { bursts } from "@/app/dev/rip3d/bursts";
import { foilPanels } from "@/lib/rip3d/burst";

it.each(["split", "lift", "spin"] as const)(
  "starts %s with intact foil and returns to the original Card pose",
  (mode) => {
    const burst = bursts[mode];
    for (const [i, panel] of foilPanels().entries()) {
      const start = burst.flight(panel, i, 0);
      for (const key of ["x", "y", "z", "pitch", "yaw", "roll"] as const) expect(start[key]).toBeCloseTo(0);
      const piece = burst.flight(panel, i, 0.45);
      expect(Math.hypot(piece.x, piece.y)).toBeGreaterThan(0.65);
    }
    const end = burst.card(1);
    for (const value of Object.values(end)) expect(value).toBeCloseTo(0);
  },
);
