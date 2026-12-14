import { describe, expect, it } from "vitest";
import { categoryOf, type Pack } from "@/lib/packs";
import { cardRarity } from "@/lib/rarity";

const punch25: Pack = {
  code: "onepiece_25",
  name: "One Piece",
  category: categoryOf("onepiece_25"),
  price: 25,
  isPublic: true,
  buybackPct: 100,
  tiers: [
    { key: "common", odds: 0.6, from: 0, to: 25, stock: undefined },
    { key: "uncommon", odds: 0.3, from: 25, to: 50, stock: undefined },
    { key: "rare", odds: 0.08, from: 50, to: 125, stock: undefined },
    { key: "epic", odds: 0.02, from: 125, to: 2501, stock: undefined },
  ],
};

describe("a Card's rarity", () => {
  it("is the vault's label, even when the insured value sits in another tier", () => {
    expect(cardRarity({ rarity: "Uncommon", insuredValue: 125 }, punch25)).toEqual({
      label: "Uncommon",
      tier: "uncommon",
    });
  });

  it("falls back to the tier holding the insured value when the vault gives no label", () => {
    expect(cardRarity({ rarity: undefined, insuredValue: 125 }, punch25)).toEqual({
      label: "Epic",
      tier: "epic",
    });
    expect(cardRarity({ rarity: " ", insuredValue: 30 }, punch25)).toEqual({
      label: "Uncommon",
      tier: "uncommon",
    });
  });

  it("keeps a label it does not know as words, with no tier and no fallback", () => {
    expect(cardRarity({ rarity: "Mythic", insuredValue: 125 }, punch25)).toEqual({
      label: "Mythic",
      tier: undefined,
    });
  });

  it("writes a known label in its tier's own spelling", () => {
    expect(cardRarity({ rarity: "uncommon" }, undefined)).toEqual({ label: "Uncommon", tier: "uncommon" });
  });

  it("is unknown with no label and no pack or insured value to place it by", () => {
    expect(cardRarity({ rarity: undefined, insuredValue: 125 }, undefined)).toBeUndefined();
    expect(cardRarity({ rarity: undefined, insuredValue: undefined }, punch25)).toBeUndefined();
  });
});
