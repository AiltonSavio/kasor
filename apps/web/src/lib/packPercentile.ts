import type { Pack } from "./packs";

export type PullStanding = {
  tier: string;
  /** The share of this pack's pulls that are in a lower tier, in whole percent: "a better pull than N%". */
  betterThanPct: number;
  /** How often this tier comes up, in whole percent. */
  tierPct: number;
  /** Insured value over the pack price. */
  timesPackPrice: number;
};

/**
 * Where a pull sits in its pack, from the machine's published odds and tier value ranges only: the tier is the one
 * whose range holds the insured value (start inside, end outside), and the percentile is the odds of the lower tiers.
 * Inside a tier the position is not known, so none is claimed.
 */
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
