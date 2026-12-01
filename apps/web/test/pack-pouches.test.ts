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

describe("the pouch a price wears (ticket 72)", () => {
  it("is the price's own for every listed price", () => {
    expect(LISTED_PRICES).toEqual([25, 50, 75, 100, 250, 500, 1000, 2500, 5000]);
    for (const price of LISTED_PRICES) {
      const src = packArtFor(price);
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

  it("falls back to the nearest pouch below for a price no pouch covers, ink and accent included", () => {
    expect(packArtFor(750)).toBe(packArtFor(500));
    expect(packInkFor(750)).toEqual(packInkFor(500));
    expect(accentFor(750)).toBe(accentFor(500));
    expect(packArtFor(10)).toBe(packArtFor(25));
    expect(accentFor(10)).toBe(accentFor(25));
  });
});
