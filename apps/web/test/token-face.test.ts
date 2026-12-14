import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SCENE_CATEGORIES } from "../src/lib/packArt";
import { PACK_H, PACK_W } from "../src/lib/packFace";
import { POUCH_PRICES } from "../src/lib/pouches";
import { TOKEN_DISC, tokenFace, tokenPackArt } from "../src/lib/tokenFace";

const PUBLIC = join(__dirname, "..", "public");

describe("a token Pack's Pouch", () => {
  it("has art for every Pack type at every price, at both sizes, 600 x 1000 with transparency", () => {
    for (const type of SCENE_CATEGORIES) {
      for (const price of POUCH_PRICES) {
        const src = tokenPackArt(price, type);
        expect(src).toBe(`/packs/token/${type}-${price}.webp`);
        const head = readFileSync(join(PUBLIC, src)).subarray(0, 30);
        expect(head.toString("ascii", 12, 16), src).toBe("VP8X");
        expect(head[20] & 0x10, `${src} alpha`).toBe(0x10);
        expect([1 + head.readUIntLE(24, 3), 1 + head.readUIntLE(27, 3)], src).toEqual([PACK_W, PACK_H]);
        expect(existsSync(join(PUBLIC, src.replace("/packs/", "/packs/small/"))), `small ${src}`).toBe(true);
      }
    }
  });

  it("takes the Pack type from its label, and the mixed Pouch for a type with no drawing", () => {
    expect(tokenPackArt(25, "One Piece")).toBe("/packs/token/onepiece-25.webp");
    expect(tokenPackArt(25, "Dragon Ball")).toBe("/packs/token/dragonball-25.webp");
    expect(tokenPackArt(25, "Comic")).toBe("/packs/token/mixed-25.webp");
    expect(tokenPackArt(25)).toBe("/packs/token/mixed-25.webp");
  });

  it("takes the colour of the nearest price at or below its own", () => {
    expect(tokenPackArt(4000, "Pokémon")).toBe("/packs/token/pokemon-2500.webp");
    expect(tokenPackArt(10, "Pokémon")).toBe("/packs/token/pokemon-25.webp");
  });
});

describe("a token Pack's face", () => {
  const face = tokenFace({ price: 25, category: "Pokémon", name: "Bonk" });

  it("puts the token's logo in the Pouch's disc, the largest thing on the Pack", () => {
    expect(TOKEN_DISC.cx).toBe(PACK_W / 2);
    expect(2 * TOKEN_DISC.r).toBeGreaterThan(0.4 * PACK_W);
    expect(2 * TOKEN_DISC.r).toBeGreaterThan(face.plate.w * 0.7);
    expect(2 * TOKEN_DISC.r).toBeGreaterThan(4 * face.price.size);
  });

  it("reads top to bottom: the token's name, its logo, the Pack type, the price", () => {
    expect(face.name?.text).toBe("BONK");
    expect(face.plate.text).toBe("POKÉMON");
    expect(face.price.text).toBe("$25 PACK");
    expect(face.name?.y ?? 0).toBeLessThan(TOKEN_DISC.cy - TOKEN_DISC.r);
    expect(face.plate.cy - face.plate.h / 2).toBeGreaterThan(TOKEN_DISC.cy + TOKEN_DISC.r);
    expect(face.price.y - face.price.size).toBeGreaterThan(face.plate.cy + face.plate.h / 2);
    expect(face.price.y).toBeLessThan(0.9 * PACK_H);
  });

  it("names the Pack type on a plate with its icon, inside the pouch for the longest type", () => {
    for (const category of ["Pokémon", "Dragon Ball", "Basketball", "One Piece", "Mixed", "Comic"]) {
      const { plate } = tokenFace({ price: 100, category, name: "Bonk" });
      expect(plate.w, category).toBeLessThanOrEqual(0.87 * PACK_W);
      expect(plate.icon.x - plate.pad, category).toBeCloseTo(PACK_W / 2 - plate.w / 2);
      expect(plate.textX + plate.textW + plate.pad, category).toBeCloseTo(PACK_W / 2 + plate.w / 2);
      expect(plate.textX, category).toBeGreaterThan(plate.icon.x + plate.icon.size);
    }
    expect(tokenFace({ price: 25, category: "Dragon Ball" }).plate.icon.id).toBe("dragonball");
    expect(tokenFace({ price: 25 }).plate.text).toBe("MIXED");
  });

  it("sets a long token name smaller and cuts a very long one, so it stays inside the pouch", () => {
    const width = (name: string) => {
      const line = tokenFace({ price: 25, name }).name;
      return (line?.text.length ?? 0) * ((line?.size ?? 0) * 0.7 + (line?.tracking ?? 0));
    };
    expect(tokenFace({ price: 25, name: "Peanut the Squirrel" }).name?.size).toBeLessThan(
      face.name?.size ?? 0,
    );
    for (const name of ["Bonk", "Peanut the Squirrel", "The Longest Token Name Anybody Ever Minted"])
      expect(width(name), name).toBeLessThanOrEqual(0.76 * PACK_W);
    expect(tokenFace({ price: 25, name: "The Longest Token Name Anybody Ever Minted" }).name?.text).toMatch(
      /…$/,
    );
  });

  it("leaves the name out when the token has none", () => {
    expect(tokenFace({ price: 25 }).name).toBeUndefined();
    expect(tokenFace({ price: 25, name: "  " }).name).toBeUndefined();
  });

  it("prints the price with thousands separators", () => {
    expect(tokenFace({ price: 2500 }).price.text).toBe("$2,500 PACK");
  });

  it("letters in white on every colour but the pale top price, which takes dark ink", () => {
    for (const price of POUCH_PRICES.filter((p) => p !== 5000))
      expect(tokenFace({ price }).ink).toBe("#FFFFFF");
    expect(tokenFace({ price: 5000 }).ink).not.toBe("#FFFFFF");
  });
});
