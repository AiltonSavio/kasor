import { payingLine } from "../approval";
import type { RipStage } from "../flow";

/** Where the purchase is: the three stages of `ripPack`, then the Card handed to the rip. */
export type PurchaseStage = RipStage | "delivered";
export type StepState = "done" | "now" | "todo";

export const TEAR_PROMPT = "Swipe along the line to tear it open, or tap";

/**
 * The one line on the rip screen, set by the dotted line (ticket 57): what the Player must do, or while the payment goes
 * through what is happening. Nothing once the tear has started; on the still pack the Open button is the instruction.
 */
export function ripLine(s: {
  stage: PurchaseStage | undefined;
  walletName: string | undefined;
  /** The pack can be torn and is waiting for the Player. */
  hint: boolean;
  /** Reduced motion: the still pack and its Open button. */
  still: boolean;
}): string | undefined {
  if (s.stage === "paying") return payingLine(s.walletName ?? "");
  if (s.still) return undefined;
  return s.hint ? TEAR_PROMPT : undefined;
}

const STEPS: Record<PurchaseStage, StepState[]> = {
  paying: ["now", "todo", "todo"],
  opening: ["done", "now", "todo"],
  pricing: ["done", "now", "todo"],
  delivered: ["done", "done", "now"],
};

/** The payment, Collector Crypt opening the pack, the Card: three steps, as the wait after a bet shows them. */
export function ripSteps(stage: PurchaseStage | undefined, cardReady: boolean): StepState[] | undefined {
  if (!stage) return undefined;
  return cardReady ? ["done", "done", "done"] : STEPS[stage];
}

export const STEP_NAMES = ["Pay for the pack", "Open the pack", "Your Card"] as const;
