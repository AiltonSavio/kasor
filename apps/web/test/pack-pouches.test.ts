import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { packArtFor, packInkFor } from "../src/lib/packArt";
import { accentFor, listableMachines } from "../src/lib/packs";
import { checkedInFranchise } from "../src/server/packCoreVerdicts";
import devnet from "./fixtures/machines-devnet-2026-11-30.json";
import mainnet from "./fixtures/machines-mainnet-2026-11-30.json";

/** Every price Kasor lists on devnet or mainnet, in any category (ticket 72). */
const LISTED_PRICES = [
  ...new Set(
    [
      ...listableMachines(devnet, "devnet", (code) => checkedInFranchise("devnet", code)),
      ...listableMachines(mainnet, "mainnet", (code) => checkedInFranchise("mainnet", code)),
    ].map((p) => p.price),
  ),
].sort((a, b) => a - b);

/** A hex colour in CIE Lab (D65), where a distance of about 2 is the smallest difference an eye notices. */
const lab = (hex: string): [number, number, number] => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const f = (v: number) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
  const fx = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const fy = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const fz = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
};
const labDistance = (a: string, b: string): number =>
  Math.hypot(...lab(a).map((v, i) => v - (lab(b)[i] ?? 0)));

describe("the pouch a price wears (ticket 72)", () => {
  it("is the price's own for every listed price", () => {
    expect(LISTED_PRICES).toEqual([25, 50, 75, 100, 250, 500, 1000, 2500, 5000]);
    for (const price of LISTED_PRICES) {
      const src = packArtFor({ price });
      expect(src).toBe(`/packs/pack-${price}.webp`);
      expect(existsSync(join(__dirname, "..", "public", src)), src).toBe(true);
    }
  });

  it("gives no two listed prices the same lettering ink or accent", () => {
    const inks = LISTED_PRICES.map((price) => packInkFor(price).ink.toLowerCase());
    const accents = LISTED_PRICES.map((price) => accentFor(price).toLowerCase());
    expect(new Set(inks).size, inks.join(" ")).toBe(LISTED_PRICES.length);
    expect(new Set(accents).size, accents.join(" ")).toBe(LISTED_PRICES.length);
  });

  it("lights no two listed prices in colours that look alike", () => {
    // No closer than the closest pair Ailton approved in round 19: the $50 brass and the black pouch's gold
    // (now $2,500), 14.1 apart.
    for (const [i, a] of LISTED_PRICES.entries()) {
      for (const b of LISTED_PRICES.slice(i + 1)) {
        expect(labDistance(accentFor(a), accentFor(b)), `$${a} and $${b}`).toBeGreaterThan(14);
      }
    }
  });

  it("falls back to the nearest pouch below for a price no pouch covers, ink and accent included", () => {
    expect(packArtFor({ price: 750 })).toBe(packArtFor({ price: 500 }));
    expect(packInkFor(750)).toEqual(packInkFor(500));
    expect(accentFor(750)).toBe(accentFor(500));
    expect(packArtFor({ price: 10 })).toBe(packArtFor({ price: 25 }));
    expect(accentFor(10)).toBe(accentFor(25));
  });
});
