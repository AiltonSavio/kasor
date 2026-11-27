import type { CSSProperties } from "react";
import type { TierKey } from "./packs";

/**
 * The one place a rarity tier gets its name, its colour and its effect before the Reveal. The colours are gem and metal tones
 * that sit in the Vault's near-black and stay clear of the profit green and loss red: pewter, aquamarine, sapphire, amethyst.
 * The effect grows with the tier: none for the common two, a soft glow for Rare, a shimmer with rising sparks for Epic.
 */
export const TIERS: Record<TierKey, { name: string; colour: string; effect: "none" | "glow" | "shimmer" }> = {
  common: { name: "Common", colour: "#aab6c2", effect: "none" },
  uncommon: { name: "Uncommon", colour: "#7cc6c2", effect: "none" },
  rare: { name: "Rare", colour: "#8eaaf7", effect: "glow" },
  epic: { name: "Epic", colour: "#c39af5", effect: "shimmer" },
};

/** The tier a rarity word names ("Rare", "epic"), or undefined for a word that is not a tier. */
export function tierOf(text: string | undefined): TierKey | undefined {
  const key = text?.trim().toLowerCase();
  return key && Object.hasOwn(TIERS, key) ? (key as TierKey) : undefined;
}

/** The style that colours an element and what it holds in its tier's colour (`--tier` in the stylesheet). */
export const tierStyle = (tier: TierKey): CSSProperties =>
  ({ "--tier": TIERS[tier].colour }) as CSSProperties;
