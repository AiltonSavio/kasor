import { walletAsks } from "../approval";
import type { RipStage } from "../flow";

export type PurchaseStage = RipStage | "delivered";

const PAYMENT_FILL = { reserving: 0.1, paying: 0.2, confirming: 0.4 } as const;
type PaymentStage = keyof typeof PAYMENT_FILL;

const inPayment = (stage: PurchaseStage | undefined): stage is PaymentStage =>
  stage !== undefined && Object.hasOwn(PAYMENT_FILL, stage);

/** The purchase gate opens on confirmation. The preview without a purchase is always paid. */
export const tearableStage = (stage: PurchaseStage | undefined): boolean => !inPayment(stage);

export const PAYMENT_LABEL = "Paying for your pack";
export const LATE_CARD_MS = 6000;

export function ripWords(s: {
  stage: PurchaseStage | undefined;
  walletName?: string;
  /** The scene is ready and waiting for a gesture. The still Pack has its own Open button. */
  hint: boolean;
  cardReady: boolean;
  /** Null until the seal has torn or the Player has pressed Open. */
  tornForMs: number | null;
}): { line?: string; progress?: { fill: number; label?: string } } {
  if (inPayment(s.stage)) {
    const fill = PAYMENT_FILL[s.stage];
    if (s.stage === "paying" && s.walletName && walletAsks(s.walletName)) {
      return { line: "Approve in your wallet", progress: { fill } };
    }
    return { progress: { fill, label: PAYMENT_LABEL } };
  }
  if (s.tornForMs === null && s.hint) return { line: "Swipe across to tear it open, or tap" };
  if (!s.cardReady && s.tornForMs !== null && s.tornForMs >= LATE_CARD_MS)
    return { line: "Your Card is on its way" };
  return {};
}
