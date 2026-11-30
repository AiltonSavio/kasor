import { existsSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { PACK_ART_PRICES, packArtFor, SCENE_CATEGORIES } from "../src/lib/packArt";
import { CATEGORIES, MIXED } from "../src/lib/packs";

const labelOf = (id: string) => [...CATEGORIES, MIXED].find((c) => c.id === id)?.label;

/** The oval the scene is printed into, in the 600 x 1000 pouch: the geometry of `design/round-29-illustrated-ovals/bake.sh`. */
const OVAL = { cx: 300, cy: 510, rx: 223, ry: 102.5 };
/** How far out from the centre the samples go (in squared oval radii), so the guilloche frame stays out of them. */
const INSIDE_FRAME = 0.85;

/**
 * The grey levels inside a pouch's oval. The bake prints the art so it reads as a positive in every ink, so one scene in two
 * pouches correlates at 0.95 or more and two different scenes at about 0.1.
 */
const ovalOf = async (file: string): Promise<number[]> => {
  const box = {
    left: Math.floor(OVAL.cx - OVAL.rx),
    top: Math.floor(OVAL.cy - OVAL.ry),
    width: Math.ceil(2 * OVAL.rx),
    height: Math.ceil(2 * OVAL.ry),
  };
  const grey = await sharp(file).extract(box).greyscale().raw().toBuffer();
  const values: number[] = [];
  for (let y = 0; y < box.height; y++) {
    for (let x = 0; x < box.width; x++) {
      const dx = (box.left + x - OVAL.cx) / OVAL.rx;
      const dy = (box.top + y - OVAL.cy) / OVAL.ry;
      if (dx * dx + dy * dy < INSIDE_FRAME) values.push(grey[y * box.width + x] ?? 0);
    }
  }
  return values;
};

const correlation = (a: number[], b: number[]): number => {
  expect(a.length).toBe(b.length);
  const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
  const [ma, mb] = [mean(a), mean(b)];
  let ab = 0;
  let aa = 0;
  let bb = 0;
  a.forEach((x, i) => {
    const [da, db] = [x - ma, (b[i] ?? 0) - mb];
    ab += da * db;
    aa += da * da;
    bb += db * db;
  });
  return ab / Math.sqrt(aa * bb);
};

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

  it("give each Pokémon price its own scene, not one scene in two pouches", async () => {
    // Every Pokémon price Kasor lists on devnet or mainnet (ticket 70), each named after its scene (ticket 71).
    const prices = [25, 50, 100, 250, 500, 1000, 2500, 5000];
    const files = prices.map((price) => packArtFor(price, "Pokémon"));
    expect(files).toEqual(prices.map((price) => `/packs/scene/pokemon-${price}.webp`));
    const ovals = await Promise.all(files.map((src) => ovalOf(join(__dirname, "..", "public", src))));
    for (let i = 0; i < files.length; i++) {
      for (let j = i + 1; j < files.length; j++) {
        expect(correlation(ovals[i] ?? [], ovals[j] ?? []), `${files[i]} and ${files[j]}`).toBeLessThan(0.5);
      }
    }
  });

  it("leave a category without a scene, or no category, on the pouch's own engraving", () => {
    expect(packArtFor(50, "Lorcana")).toBe("/packs/pack-50.webp");
    expect(packArtFor(50)).toBe("/packs/pack-50.webp");
  });
});
