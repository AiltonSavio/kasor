import { walletAsks } from "../approval";
import type { RipStage } from "../flow";

export type PurchaseStage = RipStage | "delivered";

const PAYMENT_FILL = { reserving: 0.1, paying: 0.2, confirming: 0.4 } as const;
type PaymentStage = keyof typeof PAYMENT_FILL;

const inPayment = (stage: PurchaseStage | undefined): stage is PaymentStage =>
  stage !== undefined && Object.hasOwn(PAYMENT_FILL, stage);

/** The purchase gate opens on confirmation. The preview without a purchase is always paid. */
export const tearableStage = (stage: PurchaseStage | undefined): boolean => !inPayment(stage);

export const LATE_CARD_MS = 6000;

/** The payment line and tear prompt share a handoff so the Player sees one instruction per frame. */
export function ripWords(s: {
  stage: PurchaseStage | undefined;
  walletName?: string;
  /** The scene is preparing, accepts a tear, or needs no gesture prompt (including the still Pack). */
  action: "preparing" | "tear" | "none";
  cardReady: boolean;
  /** Null until the seal has torn or the Player has pressed Open. */
  tornForMs: number | null;
  /** The Card was delivered but the move to its screen was lost (ticket 118): the screen is loading as a full page. */
  moveLost?: boolean;
}): { line?: string; progress?: { fill: number; label?: string } } {
  if (inPayment(s.stage)) {
    const fill = PAYMENT_FILL[s.stage];
    if (s.stage === "paying" && s.walletName && walletAsks(s.walletName)) {
      return { line: "Approve in your wallet", progress: { fill } };
    }
    return { progress: { fill, label: "Paying for your pack" } };
  }
  if (s.moveLost) return { line: "Your Card is in Your Cards" };
  // Payment can beat the scene to the screen. Keep its completed line until the actual handoff.
  if (s.stage && s.action === "preparing") return { progress: { fill: 1 } };
  if (s.tornForMs === null && s.action === "tear") return { line: "Swipe across to tear it open, or tap" };
  if (!s.cardReady && s.tornForMs !== null && s.tornForMs >= LATE_CARD_MS)
    return { line: "Your Card is on its way" };
  return {};
}
