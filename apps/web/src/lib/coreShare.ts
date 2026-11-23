import type { TierKey } from "./packs";

/** A pack is offered when at least this share of its pulls are Core, the only kind our program can hold. */
export const CORE_SHARE_MIN = 0.9;
/** The pulls' own standard is trusted only when at least this many of the last 50 state it. */
export const MIN_STATED_PULLS = 20;

export type PullCounts = { core: number; notCore: number; unknown: number };
export type TierShare = { tier: TierKey; core: number; n: number };

export type CoreVerdict = {
  /** Undefined when nothing could be decided: unknown is neither shown nor hidden. */
  shown: boolean | undefined;
  /** The Core share of the pack's pulls, 0 to 1. */
  share: number | undefined;
  method: "pulls" | "odds" | "unknown";
};

/**
 * Whether a machine's pulls are mostly Cards we can hold. First by its last real pulls (`nft_standard` from the winners
 * feed; a pull whose standard is not stated counts neither way), when at least 20 of them state it. Otherwise by the
 * Core share of a sample of cards in each tier, read on chain, weighted by the machine's published tier odds (a tier
 * with no sample is left out and the rest renormalised). With neither, the answer is unknown, never a guess.
 * The app and `scripts/pack-core-report.ts` both decide with this function.
 */
export function coreVerdict(input: {
  pulls: PullCounts | undefined;
  tiers?: TierShare[];
  odds: Partial<Record<TierKey, number>>;
}): CoreVerdict {
  const decided = (share: number, method: "pulls" | "odds"): CoreVerdict => ({
    shown: share >= CORE_SHARE_MIN - 1e-9,
    share,
    method,
  });
  const stated = input.pulls ? input.pulls.core + input.pulls.notCore : 0;
  if (input.pulls && stated >= MIN_STATED_PULLS) return decided(input.pulls.core / stated, "pulls");

  let weighted = 0;
  let weight = 0;
  for (const t of input.tiers ?? []) {
    const odds = input.odds[t.tier] ?? 0;
    if (t.n > 0 && odds > 0) {
      weighted += odds * (t.core / t.n);
      weight += odds;
    }
  }
  if (weight > 0) return decided(weighted / weight, "odds");
  return { shown: undefined, share: undefined, method: "unknown" };
}

/** "About 1 in N pulls": N is 1 over the share not Core, rounded; nothing when every pull is Core or the share is unknown. */
export function oneInN(share: number | undefined): number | undefined {
  if (share === undefined || share >= 1) return undefined;
  return Math.round(1 / (1 - share));
}
