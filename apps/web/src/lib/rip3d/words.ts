import { walletAsks } from "../approval";
import type { RipStage } from "../flow";
import { BACK_SOON } from "../originWait";
import { isPaymentStage, type PaymentStage } from "../packPayment";

export type PurchaseStage = RipStage | "delivered";

const PAYMENT_FILL: Record<PaymentStage, number> = {
  reconnecting: 0.1,
  reserving: 0.1,
  paying: 0.2,
  confirming: 0.4,
};

const inPayment = (stage: PurchaseStage | undefined): stage is PaymentStage =>
  stage !== undefined && isPaymentStage(stage);

export const tearableStage = (stage: PurchaseStage | undefined): boolean => !inPayment(stage);

export const LATE_CARD_MS = 6000;

export function ripWords(s: {
  stage: PurchaseStage | undefined;
  walletName?: string;
  action: "preparing" | "tear" | "none";
  cardReady: boolean;
  tornForMs: number | null;
  moveLost?: boolean;
}): { line?: string; progress?: { fill: number; label?: string } } {
  if (inPayment(s.stage)) {
    const fill = PAYMENT_FILL[s.stage];
    if (s.stage === "reconnecting") return { line: BACK_SOON, progress: { fill } };
    if (s.stage === "paying" && s.walletName && walletAsks(s.walletName)) {
      return { line: "Approve in your wallet", progress: { fill } };
    }
    return { progress: { fill, label: "Paying for your pack" } };
  }
  if (s.moveLost) return { line: "Your Card is in Your Cards" };
  if (s.stage && s.action === "preparing") return { progress: { fill: 1 } };
  if (s.tornForMs === null && s.action === "tear") return { line: "Swipe across to tear it open, or tap" };
  if (!s.cardReady && s.tornForMs !== null && s.tornForMs >= LATE_CARD_MS)
    return { line: "Your Card is on its way" };
  return {};
}
