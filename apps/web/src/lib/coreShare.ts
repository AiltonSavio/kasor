import type { TierKey } from "./packs";

/** A pack is offered when at least this share of its pulls are Cards our program can hold: Core assets and Collector Crypt pNFTs. */
export const CORE_SHARE_MIN = 0.9;
/** The pulls' own standard is trusted only when at least this many of the last 50 state it. */
export const MIN_STATED_PULLS = 20;

/** Pulls by whether the program can hold them: `supported` is a Core asset, a pNFT or a legacy NFT it lends against now, `unsupported` is anything else (a compressed NFT, say). */
export type PullCounts = {
  supported: number;
  unsupported: number;
  unknown: number;
  /** Included in stated pulls for the eligibility threshold. Their rule set was not confirmed. */
  unconfirmedPnft?: number;
  /** How many of `unsupported` are compressed NFTs (a standard named "cnft..."). The rest are of unknown or other standards. */
  compressed?: number;
};
export type TierShare = { tier: TierKey; supported: number; n: number };

export type CoreVerdict = {
  /** Undefined when nothing could be decided: unknown is neither shown nor hidden. */
  shown: boolean | undefined;
  /** Estimated supported share, omitted if the estimate conflicts with an observed unsupported pull. */
  share?: number;
  /** A recent unsupported pull is known, but its frequency cannot be estimated from the samples. */
  unsupportedObserved?: true;
  /** Every unsupported pull behind the figure is a compressed NFT, so the Player may be told they are compressed. */
  compressedOnly?: true;
  /** The figure counts pNFT pulls whose rule set was not confirmed, so some of what it calls unsupported may be borrowable. */
  includesUnconfirmed?: true;
  method: "pulls" | "odds" | "unknown";
};

/**
 * Whether a machine's pulls are mostly Cards we can hold. First by its last real pulls (`nft_standard` from the winners
 * feed, "core", "pnft" and "nft" counting when lending against them is on; a pull whose standard is not stated counts neither way), when at least 20 of them state it. Otherwise by the
 * share of a sample of cards that are supported in each tier, read on chain, weighted by the machine's published tier odds (a tier
 * with no sample is left out and the rest renormalised). With neither, the answer is unknown, never a guess.
 * The app and `scripts/pack-core-report.ts` both decide with this function.
 */
export function coreVerdict(input: {
  pulls: PullCounts | undefined;
  tiers?: TierShare[];
  odds: Partial<Record<TierKey, number>>;
}): CoreVerdict {
  const unsupported = input.pulls?.unsupported ?? 0;
  const unconfirmed = input.pulls?.unconfirmedPnft ?? 0;
  // Compressed only when nothing else is in the figure: no unsupported pull of another standard and no pNFT whose rule set is unconfirmed.
  const compressedOnly = unsupported > 0 && unconfirmed === 0 && input.pulls?.compressed === unsupported;
  const flags = (
    compressed: boolean,
    lossy: boolean,
  ): Pick<CoreVerdict, "compressedOnly" | "includesUnconfirmed"> => ({
    ...(compressed && compressedOnly ? { compressedOnly: true as const } : {}),
    ...(lossy && unconfirmed > 0 ? { includesUnconfirmed: true as const } : {}),
  });
  const decided = (share: number, method: "pulls" | "odds"): CoreVerdict => ({
    shown: share >= CORE_SHARE_MIN - 1e-9,
    share,
    method,
    ...flags(method === "pulls", share < 1),
  });
  const stated = input.pulls
    ? input.pulls.supported + input.pulls.unsupported + (input.pulls.unconfirmedPnft ?? 0)
    : 0;
  if (input.pulls && stated >= MIN_STATED_PULLS) return decided(input.pulls.supported / stated, "pulls");

  let weighted = 0;
  let weight = 0;
  for (const t of input.tiers ?? []) {
    const odds = input.odds[t.tier] ?? 0;
    if (t.n > 0 && odds > 0) {
      weighted += odds * (t.supported / t.n);
      weight += odds;
    }
  }
  if (weight > 0) {
    // All sampled tier cards qualify, but the sparse winners feed can still prove an exception.
    if (weighted === weight && input.pulls && input.pulls.unsupported > 0) {
      return {
        shown: true,
        method: "odds",
        unsupportedObserved: true,
        ...flags(true, true),
      };
    }
    return decided(weighted / weight, "odds");
  }
  return { shown: undefined, share: undefined, method: "unknown" };
}

/** "About 1 in N pulls": N is 1 over the share not supported, rounded; nothing when every pull can be held or the share is unknown. */
export function oneInN(share: number | undefined): number | undefined {
  if (share === undefined || share >= 1) return undefined;
  return Math.round(1 / (1 - share));
}
