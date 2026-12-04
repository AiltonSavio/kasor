import type { Pack } from "./packs";

export type PullStanding = { tier: string };

export function pullStanding(pack: Pack, insuredValue: number): PullStanding | undefined {
  if (!Number.isFinite(insuredValue)) return undefined;
  const tier = pack.tiers.find((t) => insuredValue >= t.from && insuredValue < t.to);
  return tier ? { tier: tier.key } : undefined;
}
