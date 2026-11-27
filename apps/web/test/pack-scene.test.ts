import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PACK_ART_PRICES, packArtFor, SCENE_CATEGORIES } from "../src/lib/packArt";
import { CATEGORIES, MIXED } from "../src/lib/packs";

const labelOf = (id: string) => [...CATEGORIES, MIXED].find((c) => c.id === id)?.label;

describe("the engraved scenes in the oval (round 29)", () => {
  it("have a pouch for every scene category at every price with art", () => {
    for (const id of SCENE_CATEGORIES) {
      expect(labelOf(id), id).toBeDefined();
      for (const price of PACK_ART_PRICES) {
        const src = packArtFor(price, labelOf(id));
        expect(src).toBe(`/packs/scene/${id}-${price}.webp`);
        expect(existsSync(join(__dirname, "..", "public", src)), src).toBe(true);
      }
    }
  });

  it("wear the pouch of the nearest price at or below, like every pack", () => {
    expect(packArtFor(2500, "One Piece")).toBe("/packs/scene/onepiece-1000.webp");
    expect(packArtFor(75, "Pokémon")).toBe("/packs/scene/pokemon-50.webp");
    expect(packArtFor(10, "Baseball")).toBe("/packs/scene/baseball-25.webp");
  });

  it("leave a category without a scene, or no category, on the pouch's own engraving", () => {
    expect(packArtFor(50, "Lorcana")).toBe("/packs/pack-50.webp");
    expect(packArtFor(50)).toBe("/packs/pack-50.webp");
  });
});
