import type { TierKey } from "./packs";

export const CORE_SHARE_MIN = 0.9;
export const MIN_STATED_PULLS = 20;

export type PullCounts = {
  supported: number;
  unsupported: number;
  unknown: number;
  unconfirmedPnft?: number;
  compressed?: number;
};
export type TierShare = { tier: TierKey; supported: number; n: number };

export type CoreVerdict = {
  shown: boolean | undefined;
  share?: number;
  unsupportedObserved?: true;
  compressedOnly?: true;
  includesUnconfirmed?: true;
  method: "pulls" | "odds" | "unknown";
};

export function coreVerdict(input: {
  pulls: PullCounts | undefined;
  tiers?: TierShare[];
  odds: Partial<Record<TierKey, number>>;
}): CoreVerdict {
  const unsupported = input.pulls?.unsupported ?? 0;
  const unconfirmed = input.pulls?.unconfirmedPnft ?? 0;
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

export function oneInN(share: number | undefined): number | undefined {
  if (share === undefined || share >= 1) return undefined;
  return Math.round(1 / (1 - share));
}
