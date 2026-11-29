import { walletAsks } from "../approval";
import type { RipStage } from "../flow";

/** Where the purchase is: the three stages of `ripPack`, then the Card handed to the rip. */
export type PurchaseStage = RipStage | "delivered";

/** The pack can be torn once the payment is confirmed or the pack has opened; the dev screen has no purchase and always can. */
export const tearableStage = (stage: PurchaseStage | undefined): boolean =>
  stage !== "paying" && stage !== "confirming";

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
  if (s.stage === "confirming") return undefined;
  if (s.still) return undefined;
  return s.hint ? TEAR_PROMPT : undefined;
}

const FILL: Record<PurchaseStage, number> = {
  paying: 0.2,
  confirming: 0.4,
  opening: 0.55,
  pricing: 0.75,
  delivered: 0.9,
};

/**
 * The slim brass progress line under the pack: how far the purchase is, while it is paid for and, after the tear, while the
 * Card is still on its way. Hidden while the swipe prompt shows (the picked Ready mockup has none). Its label shows only when no
 * instruction is on screen (not while a real wallet is asked to approve), so there is one sentence at a time.
 */
export function ripProgress(
  stage: PurchaseStage | undefined,
  cardReady: boolean,
  line: string | undefined,
): { fill: number; label?: string } | undefined {
  if (!stage || cardReady || line === TEAR_PROMPT) return undefined;
  return line === undefined ? { fill: FILL[stage], label: RIP_PROGRESS_LABEL } : { fill: FILL[stage] };
}
