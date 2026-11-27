import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PACK_ART_PRICES, packArtFor } from "../src/lib/packArt";
import { PACK_H } from "../src/lib/packFace";
import {
  centreShapes,
  centreStyle,
  guilloche,
  inkTone,
  OBJECT_VIEW,
  offset,
  PACK_CENTRE,
  pokemonBall,
} from "../src/lib/packObject";

const numbers = (d: string) => (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
const styles = [
  { treatment: "enamel", ring: false },
  { treatment: "enamel", ring: true },
  { treatment: "foil", ring: false },
  { treatment: "foil", ring: true },
] as const;

describe("the centre object of a pack", () => {
  it("gives each Pokémon tier its own ball, a price between tiers the one below", () => {
    expect([25, 50, 100, 250, 1000].map(pokemonBall)).toEqual(["poke", "great", "ultra", "master", "grail"]);
    expect(pokemonBall(10)).toBe("poke");
    expect(pokemonBall(75)).toBe("great");
    expect(pokemonBall(2500)).toBe("grail");
  });

  it("draws Pokémon, One Piece and Baseball, and nothing for a category without an object", () => {
    for (const style of styles) {
      for (const [category, price] of [
        ["Pokémon", 25],
        ["One Piece", 50],
        ["Baseball", 50],
      ] as const) {
        expect(
          centreShapes(category, price, style, "#1E4A34").length,
          `${category} ${style.treatment}`,
        ).toBeGreaterThan(3);
      }
      expect(centreShapes("Riftbound", 50, style, "#1E4A34")).toEqual([]);
    }
  });

  it("stays inside its view, so it stays between the pack's calm zones", () => {
    for (const style of styles) {
      for (const shape of centreShapes("Baseball", 50, style, "#1E4A34").concat(
        centreShapes("One Piece", 50, style, "#1E4A34"),
        centreShapes("Pokémon", 250, style, "#1E4A34"),
      )) {
        // arc radii are numbers too, and none is larger than the view
        for (const v of numbers(shape.d)) {
          expect(v).toBeGreaterThanOrEqual(-1);
          expect(v).toBeLessThanOrEqual(OBJECT_VIEW + 1);
        }
      }
    }
    const top = PACK_CENTRE.cy - PACK_CENTRE.size / 2;
    const bottom = PACK_CENTRE.cy + PACK_CENTRE.size / 2;
    expect(top).toBeGreaterThan(0.28 * PACK_H);
    expect(bottom).toBeLessThan(0.74 * PACK_H);
  });

  it("uses one ink in the foil treatment, its tones opaque and apart", () => {
    const fills = new Set(
      centreShapes("Pokémon", 25, { treatment: "foil", ring: false }, "#1E4A34")
        .map((s) => s.fill)
        .filter((c): c is string => Boolean(c)),
    );
    expect(fills).toEqual(
      new Set([inkTone("#1E4A34", "dark"), inkTone("#1E4A34", "mid"), inkTone("#1E4A34", "light")]),
    );
    expect(inkTone("#1E4A34", "dark")).toBe("#1e4a34");
    // a light ink darkens for its lighter parts, so they still stand apart on a dark foil
    expect(Number.parseInt(inkTone("#F4EFE6", "light").slice(1, 3), 16)).toBeLessThan(0xf4);
  });

  it("weaves a true, periodic guilloche: every strand closes and repeats its lobes", () => {
    const strands = guilloche(100, 6, 1.6, 30, 6, 600);
    expect(strands).toHaveLength(6);
    for (const d of strands) {
      const n = numbers(d);
      const r = (i: number) =>
        Math.hypot((n[2 * i] ?? 0) - OBJECT_VIEW / 2, (n[2 * i + 1] ?? 0) - OBJECT_VIEW / 2);
      // 30 lobes in 600 samples: the radius repeats every 20 samples
      for (let i = 0; i < 40; i++) expect(Math.abs(r(i) - r(i + 20))).toBeLessThan(0.02);
      expect(d.endsWith("Z")).toBe(true);
    }
  });

  it("moves a path by an offset without touching arc radii or flags", () => {
    expect(offset("M10 20L30 40A5 5 0 0 1 50 60Z", 1, 2)).toBe("M11 22L31 42A5 5 0 0 1 51 62Z");
  });

  it("reads its style from the build setting", () => {
    expect(centreStyle(undefined)).toBeUndefined();
    expect(centreStyle("enamel")).toEqual({ treatment: "enamel", ring: false });
    expect(centreStyle("foil-ring")).toEqual({ treatment: "foil", ring: true });
    expect(centreStyle("glitter")).toBeUndefined();
  });

  it("has a blank and an emptied-oval pouch for every price with art", () => {
    for (const price of PACK_ART_PRICES) {
      const src = packArtFor(price) ?? "";
      for (const dir of ["/packs/blank/", "/packs/oval/"]) {
        const file = join(__dirname, "..", "public", src.replace("/packs/", dir));
        expect(existsSync(file), file).toBe(true);
      }
    }
  });
});
