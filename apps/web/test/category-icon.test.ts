import { describe, expect, it } from "vitest";
import {
  CARD_ICON,
  categoryIcon,
  ICON_IDS,
  ICON_STROKE,
  ICON_VIEW,
  ICON_ZOOM,
  pathPoints,
} from "../src/lib/categoryIcon";

describe("the pack filter's category icons", () => {
  it("draw every icon, outline and stroke included, inside its view at its zoom (the One Piece hat was cut on the sides)", () => {
    const half = ICON_VIEW / 2;
    for (const id of [...ICON_IDS, "card"]) {
      const shapes = id === "card" ? CARD_ICON() : categoryIcon(id);
      const zoom = ICON_ZOOM[id] ?? 1;
      for (const s of shapes) {
        const pad = s.kind === "line" || s.kind === "accent-line" ? ICON_STROKE / 2 : 0;
        for (const [x, y] of pathPoints(s.d)) {
          expect(Math.abs(x - half) * zoom + pad, `${id} x`).toBeLessThanOrEqual(half);
          expect(Math.abs(y - half) * zoom + pad, `${id} y`).toBeLessThanOrEqual(half);
        }
      }
    }
  });
});

describe("the Your Cards icon options", () => {
  it("each stays inside its view, stroke included, and has one brass accent", async () => {
    const { CARDS_ICONS } = await import("../src/lib/cardsIcon");
    const half = ICON_VIEW / 2;
    for (const [name, make] of Object.entries(CARDS_ICONS)) {
      const shapes = make();
      expect(shapes.filter((s) => s.kind.startsWith("accent")).length, name).toBeGreaterThan(0);
      for (const s of shapes) {
        const pad = s.kind === "line" ? ICON_STROKE / 2 : 0;
        for (const [x, y] of pathPoints(s.d)) {
          expect(Math.abs(x - half) + pad, `${name} x`).toBeLessThanOrEqual(half);
          expect(Math.abs(y - half) + pad, `${name} y`).toBeLessThanOrEqual(half);
        }
      }
    }
  });
});
