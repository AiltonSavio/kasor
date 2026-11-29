import { walletAsks } from "../approval";
import type { RipStage } from "../flow";

/** Where the purchase is: the three stages of `ripPack`, then the Card handed to the rip. */
export type PurchaseStage = RipStage | "delivered";

export const TEAR_PROMPT = "Swipe across to tear it open, or tap";
export const RIP_PROGRESS_LABEL = "Opening your pack";

/**
 * The one line by the dotted line (ticket 57, round 31 S1): what the Player must do. A real wallet's approval while paying, the
 * swipe prompt once the pack can be torn, nothing otherwise (the progress line says what is happening); on the still pack the
 * Open button is the instruction.
 */
export function ripLine(s: {
  stage: PurchaseStage | undefined;
  walletName: string | undefined;
  /** The pack can be torn and is waiting for the Player. */
  hint: boolean;
  /** Reduced motion: the still pack and its Open button. */
  still: boolean;
}): string | undefined {
  if (s.stage === "paying") return walletAsks(s.walletName ?? "") ? "Approve in your wallet" : undefined;
  if (s.still) return undefined;
  return s.hint ? TEAR_PROMPT : undefined;
}

const FILL: Record<PurchaseStage, number> = { paying: 0.3, opening: 0.55, pricing: 0.75, delivered: 0.9 };

/**
 * The slim brass progress line under the pack: how far the purchase is, while it is paid for and, after the tear, while the
 * Card is still on its way. Hidden while the swipe prompt shows (the picked Ready mockup has none). Its label shows while the
 * pack is paid for and whenever no instruction is on screen, so there is one instruction at a time.
 */
export function ripProgress(
  stage: PurchaseStage | undefined,
  cardReady: boolean,
  line: string | undefined,
): { fill: number; label?: string } | undefined {
  if (!stage || cardReady || line === TEAR_PROMPT) return undefined;
  const labelled = stage === "paying" || line === undefined;
  return labelled ? { fill: FILL[stage], label: RIP_PROGRESS_LABEL } : { fill: FILL[stage] };
}
