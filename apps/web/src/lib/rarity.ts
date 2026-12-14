import type { CSSProperties } from "react";
import type { Pack, TierKey } from "./packs";
import { pullTier } from "./pullTier";

export const TIERS: Record<TierKey, { name: string; colour: string; effect: "none" | "glow" | "shimmer" }> = {
  common: { name: "Common", colour: "#aab6c2", effect: "none" },
  uncommon: { name: "Uncommon", colour: "#7cc6c2", effect: "none" },
  rare: { name: "Rare", colour: "#8eaaf7", effect: "glow" },
  epic: { name: "Epic", colour: "#c39af5", effect: "shimmer" },
};

export function tierOf(text: string | undefined): TierKey | undefined {
  const key = text?.trim().toLowerCase();
  return key && Object.hasOwn(TIERS, key) ? (key as TierKey) : undefined;
}

export const tierStyle = (tier: TierKey): CSSProperties =>
  ({ "--tier": TIERS[tier].colour }) as CSSProperties;

export type CardRarity = { label: string; tier: TierKey | undefined };

/**
 * A Card's rarity, the one answer for its label, its light, its tile in its pack and its reveal: the vault's own label
 * for the pull (what the Pack's odds were drawn on), else the pack's tier whose range holds the insured value.
 */
export function cardRarity(
  card: { rarity?: string | undefined; insuredValue?: number | undefined },
  pack: Pack | undefined,
): CardRarity | undefined {
  const label = card.rarity?.trim();
  if (label) {
    const tier = tierOf(label);
    return { label: tier ? TIERS[tier].name : label, tier };
  }
  const placed = pack && card.insuredValue !== undefined ? pullTier(pack, card.insuredValue) : undefined;
  const tier = tierOf(placed);
  return tier ? { label: TIERS[tier].name, tier } : undefined;
}
