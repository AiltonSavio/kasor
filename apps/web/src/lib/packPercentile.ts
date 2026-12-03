import type { Pack } from "./packs";

export type PullStanding = {
  tier: string;
  betterThanPct: number;
  tierPct: number;
  timesPackPrice: number;
};

export function pullStanding(pack: Pack, insuredValue: number): PullStanding | undefined {
  if (!Number.isFinite(insuredValue)) return undefined;
  const tiers = [...pack.tiers].sort((a, b) => a.from - b.from);
  const index = tiers.findIndex((t) => insuredValue >= t.from && insuredValue < t.to);
  const tier = tiers[index];
  if (!tier) return undefined;
  const below = tiers.slice(0, index).reduce((sum, t) => sum + t.odds, 0);
  return {
    tier: tier.key,
    betterThanPct: Math.round(below * 100),
    tierPct: Math.round(tier.odds * 100),
    timesPackPrice: insuredValue / pack.price,
  };
}
