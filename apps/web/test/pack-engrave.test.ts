import { describe, expect, it } from "vitest";
import { ENGRAVE_PLACE, engraveLayers, engraveStyle, OVAL, PITCH } from "../src/lib/packEngrave";
import { PACK_H } from "../src/lib/packFace";
import { OBJECT_VIEW } from "../src/lib/packObject";

const styles = ["line", "contour", "medal"] as const;
const cases = [
  ["Pokémon", 25],
  ["Pokémon", 50],
  ["Pokémon", 100],
  ["Pokémon", 250],
  ["One Piece", 50],
  ["Baseball", 50],
] as const;

describe("the engraving inside a pack's oval", () => {
  it("draws every franchise object in every style, background first and the object's edge last", () => {
    for (const style of styles) {
      for (const [category, price] of cases) {
        const layers = engraveLayers(category, price, style, "#1E4A34");
        expect(layers.length, `${category} ${price} ${style}`).toBeGreaterThan(2);
        // the background is cut out where the object stands, and the last layer is the outline on top
        expect(layers[0]?.knock.length).toBeGreaterThan(0);
        expect(layers.at(-1)?.knock).toEqual([]);
      }
      expect(engraveLayers("Riftbound", 50, style, "#1E4A34")).toEqual([]);
    }
  });

  it("never lets a part print under a later one: each region cuts out every region drawn after it", () => {
    const layers = engraveLayers("Pokémon", 25, "line", "#1E4A34").filter((l) => l.clip);
    layers.forEach((l, i) => {
      expect(l.knock).toEqual(layers.slice(i + 1).map((m) => m.clip));
    });
  });

  it("uses one ink only", () => {
    for (const style of styles) {
      const colours = new Set(
        engraveLayers("Pokémon", 100, style, "#182A60").flatMap((l) =>
          l.shapes.flatMap((s) => [s.fill, s.stroke].filter(Boolean)),
        ),
      );
      expect([...colours]).toEqual(["#182A60"]);
    }
  });

  it("keeps lines at least one pitch apart, which survives a phone: 6.5 art units, 3 device px at 2x", () => {
    expect(PITCH * ENGRAVE_PLACE.scale).toBeGreaterThanOrEqual(6.4);
    // the ruled background: consecutive rows are one pitch apart
    const bg = engraveLayers("Pokémon", 25, "line", "#000")[0]?.shapes[0]?.d ?? "";
    const ys = [...bg.matchAll(/M-?[\d.]+ (-?[\d.]+)/g)].map((m) => Number(m[1]));
    for (let i = 1; i < ys.length; i++)
      expect(Math.abs((ys[i] ?? 0) - (ys[i - 1] ?? 0))).toBeCloseTo(PITCH, 1);
  });

  it("sits inside the oval, which sits between the calm zones", () => {
    expect(OVAL.cy - OVAL.ry).toBeGreaterThan(0.28 * PACK_H);
    expect(OVAL.cy + OVAL.ry).toBeLessThan(0.74 * PACK_H);
    // the ball fills most of the oval's height
    const ball = 160 * ENGRAVE_PLACE.scale;
    expect(ball / (2 * OVAL.ry)).toBeGreaterThan(0.85);
    expect(ball / (2 * OVAL.ry)).toBeLessThan(1);
    expect(OBJECT_VIEW * ENGRAVE_PLACE.scale).toBeLessThan(2 * OVAL.rx);
  });

  it("reads its style from the build setting", () => {
    expect(engraveStyle(undefined)).toBeUndefined();
    expect(engraveStyle("contour")).toBe("contour");
    expect(engraveStyle("sketch")).toBeUndefined();
  });
});
