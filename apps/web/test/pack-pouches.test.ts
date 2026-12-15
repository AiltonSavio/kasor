import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pouchFace } from "../src/lib/pouchFace";

const plateInk = (price: number) => pouchFace({ price }).plate.ink;

import { accentFor, listableMachines } from "../src/lib/packs";
import { checkedInStock } from "../src/server/packSplit/packStock";
import devnet from "./fixtures/machines-devnet-2026-11-30.json";
import mainnet from "./fixtures/machines-mainnet-2026-11-30.json";

const LISTED_PRICES = [
  ...new Set(
    [
      ...listableMachines(devnet, "devnet", (code) => checkedInStock("devnet", code)),
      ...listableMachines(mainnet, "mainnet", (code) => checkedInStock("mainnet", code)),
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
      const src = pouchFace({ price }).art;
      expect(src).toBe(`/packs/token/mixed-${price}.webp`);
      expect(existsSync(join(__dirname, "..", "public", src)), src).toBe(true);
    }
  });

  it("gives no two listed prices the same plate ink or accent", () => {
    const inks = LISTED_PRICES.map((price) => plateInk(price).toLowerCase());
    const accents = LISTED_PRICES.map((price) => accentFor(price).toLowerCase());
    expect(new Set(inks).size, inks.join(" ")).toBe(LISTED_PRICES.length);
    expect(new Set(accents).size, accents.join(" ")).toBe(LISTED_PRICES.length);
  });

  it("lights no two listed prices in colours that look alike", () => {
    for (const [i, a] of LISTED_PRICES.entries()) {
      for (const b of LISTED_PRICES.slice(i + 1)) {
        expect(labDistance(accentFor(a), accentFor(b)), `$${a} and $${b}`).toBeGreaterThan(14);
      }
    }
  });

  it("falls back to the nearest pouch below for a price no pouch covers, ink and accent included", () => {
    expect(pouchFace({ price: 750 }).art).toBe(pouchFace({ price: 500 }).art);
    expect(plateInk(750)).toEqual(plateInk(500));
    expect(accentFor(750)).toBe(accentFor(500));
    expect(pouchFace({ price: 10 }).art).toBe(pouchFace({ price: 25 }).art);
    expect(accentFor(10)).toBe(accentFor(25));
  });
});
