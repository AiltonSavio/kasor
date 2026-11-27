import { describe, expect, it } from "vitest";
import { TIER_KEYS } from "../src/lib/packs";
import { TIERS, tierOf, tierStyle } from "../src/lib/rarity";

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
};

describe("each rarity tier has its own colour, from one map", () => {
  it("covers every tier the packs have, each with a different colour", () => {
    expect(Object.keys(TIERS).sort()).toEqual([...TIER_KEYS].sort());
    const colours = TIER_KEYS.map((k) => TIERS[k].colour);
    expect(new Set(colours).size).toBe(colours.length);
  });

  it("reads as text on the Vault's ground and tiles (WCAG AA, 4.5:1), and is dark-text safe as a tag (on-accent ink)", () => {
    for (const k of TIER_KEYS) {
      expect(contrast(TIERS[k].colour, "#07090c")).toBeGreaterThan(4.5);
      expect(contrast(TIERS[k].colour, "#11161c")).toBeGreaterThan(4.5);
      expect(contrast(TIERS[k].colour, "#1a1409")).toBeGreaterThan(4.5);
    }
  });

  it("stays clear of the profit green and the loss red", () => {
    for (const k of TIER_KEYS) {
      expect(TIERS[k].colour).not.toBe("#3ddc84");
      expect(TIERS[k].colour).not.toBe("#ff5d5d");
    }
  });

  it("gives a bigger effect to a higher tier: none, none, glow, shimmer", () => {
    expect(TIER_KEYS.map((k) => TIERS[k].effect)).toEqual(["none", "none", "glow", "shimmer"]);
  });

  it("knows a tier by its word in any case, and nothing else", () => {
    expect(tierOf("Epic")).toBe("epic");
    expect(tierOf(" rare ")).toBe("rare");
    expect(tierOf("Mythic")).toBeUndefined();
    expect(tierOf("constructor")).toBeUndefined();
    expect(tierOf(undefined)).toBeUndefined();
    expect(tierStyle("rare")).toEqual({ "--tier": TIERS.rare.colour });
  });
});
