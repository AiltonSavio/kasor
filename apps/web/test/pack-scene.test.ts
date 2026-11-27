import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PACK_ART_PRICES, packArtFor } from "../src/lib/packArt";
import { pouchFor } from "../src/lib/packEngrave";
import { SCENE_CATEGORIES, sceneHero } from "../src/lib/packScene";
import { CATEGORIES, MIXED } from "../src/lib/packs";

afterEach(() => vi.unstubAllEnvs());

describe("the engraved scene pouches", () => {
  it("have a baked pouch for every scene category at every price with art, in both hero sizes", () => {
    for (const hero of ["large", "small"]) {
      for (const id of SCENE_CATEGORIES) {
        for (const price of PACK_ART_PRICES) {
          const file = join(__dirname, "..", "public", "packs", "scene", hero, `${id}-${price}.webp`);
          expect(existsSync(file), file).toBe(true);
        }
      }
    }
  });

  it("are what a pack is drawn on when the build asks for them, and win over the round 28 engraving", () => {
    vi.stubEnv("NEXT_PUBLIC_PACK_SCENE", "small");
    vi.stubEnv("NEXT_PUBLIC_PACK_ENGRAVE", "line");
    expect(pouchFor(50, "One Piece")).toBe("/packs/scene/small/onepiece-50.webp");
    expect(pouchFor(250, MIXED.label)).toBe("/packs/scene/small/mixed-250.webp");
    // a category without a scene keeps its round 28 treatment or the production pouch
    expect(pouchFor(50, "Lorcana")).toBe(packArtFor(50));
  });

  it("are off unless the build asks, and every scene category is in the category table", () => {
    expect(sceneHero(undefined)).toBeUndefined();
    expect(sceneHero("huge")).toBeUndefined();
    const ids = [...CATEGORIES, MIXED].map((c) => c.id);
    for (const id of SCENE_CATEGORIES) expect(ids).toContain(id);
  });
});
