import type { Pack } from "./packs";

/** The tier of its pack whose value range holds a pull's insured value. */
export function pullTier(pack: Pack, insuredValue: number): string | undefined {
  if (!Number.isFinite(insuredValue)) return undefined;
  return pack.tiers.find((t) => insuredValue >= t.from && insuredValue < t.to)?.key;
}
