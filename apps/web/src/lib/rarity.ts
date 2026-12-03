import type { CSSProperties } from "react";
import type { TierKey } from "./packs";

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
