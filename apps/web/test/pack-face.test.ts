import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PACK_ART_PRICES, packArtFor, packInkFor } from "../src/lib/packArt";
import { PACK_SEAL, PACK_W, packLettering } from "../src/lib/packFace";

describe("pack lettering", () => {
  it("sets the franchise name and the price, top to bottom, under the seal", () => {
    const lines = packLettering(25, "Pokémon");
    expect(lines.map((l) => l.text)).toEqual(["POKÉMON", "$25"]);
    expect(PACK_SEAL.cy + PACK_SEAL.size / 2).toBeLessThan((lines[0]?.y ?? 0) - (lines[0]?.size ?? 0));
    const ys = lines.map((l) => l.y);
    expect([...ys].sort((a, b) => a - b)).toEqual(ys);
  });

  it("leaves out the franchise name when there is none", () => {
    expect(packLettering(50).map((l) => l.text)).toEqual(["$50"]);
  });

  it("keeps the mark and name in the calm top area and the price in the calm lower band", () => {
    const [name, price] = packLettering(100, "One Piece");
    expect(PACK_SEAL.cy + PACK_SEAL.size / 2).toBeLessThan(0.3 * 1000);
    expect(name?.y).toBeLessThan(0.3 * 1000);
    expect(price?.y).toBeGreaterThan(0.72 * 1000);
    expect(price?.y).toBeLessThan(0.9 * 1000);
  });

  it("sets a longer price smaller so it stays inside the pouch", () => {
    const size = (p: number) => packLettering(p).at(-1)?.size ?? 0;
    expect(size(1000)).toBeLessThan(size(25));
    expect(size(1000) * 5 * 0.6).toBeLessThanOrEqual(PACK_W * 0.6);
  });
});

describe("pack art", () => {
  it("has a file, and lettering with its own price, for every price in the map", () => {
    expect(PACK_ART_PRICES).toEqual(expect.arrayContaining([25, 50, 100, 250]));
    for (const price of PACK_ART_PRICES) {
      const src = packArtFor({ price });
      expect(src, `art for $${price}`).toBeDefined();
      const file = join(__dirname, "..", "public", src ?? "");
      expect(existsSync(file), file).toBe(true);
      // the art is 600 x 1000 with transparency, as the pack frame and the 3D pack expect: a WebP's VP8X header holds it
      const head = readFileSync(file).subarray(0, 30);
      expect(head.toString("ascii", 12, 16)).toBe("VP8X");
      expect(head[20] & 0x10, "alpha flag").toBe(0x10);
      expect(1 + head.readUIntLE(24, 3)).toBe(600);
      expect(1 + head.readUIntLE(27, 3)).toBe(1000);
      expect(packLettering(price, "Pokémon").at(-1)?.text).toBe(`$${price.toLocaleString("en-US")}`);
    }
  });
});

describe("every price wears a pouch, never the CSS ticket (Ailton, 2026-11-26)", () => {
  it("the pouch of the nearest price at or below it, and the cheapest pouch below the cheapest price", () => {
    expect(packArtFor({ price: 2500 })).toBe("/packs/pack-1000.webp");
    expect(packArtFor({ price: 5000 })).toBe("/packs/pack-1000.webp");
    expect(packArtFor({ price: 75 })).toBe("/packs/pack-50.webp");
    expect(packArtFor({ price: 500 })).toBe("/packs/pack-250.webp");
    expect(packArtFor({ price: 10 })).toBe("/packs/pack-25.webp");
    expect(packArtFor({ price: 25 })).toBe("/packs/pack-25.webp");
  });
  it("its lettering takes that pouch's ink, and its own price with thousands separators", () => {
    expect(packInkFor(2500)).toEqual(packInkFor(1000));
    expect(packLettering(2500).at(-1)?.text).toBe("$2,500");
  });
});
