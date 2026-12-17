import { walletAsks } from "./approval";
import type { RipStage } from "./flow";
import { BACK_SOON } from "./originWait";
import type { PurchaseStage } from "./rip3d/words";

export type PackPayment = { stage: PaymentStage; failed?: string; problem?: string };

export type PaymentStage = Extract<RipStage, "reconnecting" | "reserving" | "paying" | "confirming">;

export const isPaymentStage = (stage: PurchaseStage): stage is PaymentStage =>
  stage === "reconnecting" || stage === "reserving" || stage === "paying" || stage === "confirming";

export const PAYMENT_TITLE = "Paying for your pack";

/** The line in the payment modal. A wallet that signs by itself gets no approval line. */
export function paymentLine(stage: PaymentStage, walletName: string): string {
  if (stage === "reconnecting") return BACK_SOON;
  if (stage === "reserving") return "Getting your pack ready";
  if (stage === "confirming") return "Confirming your payment";
  return walletAsks(walletName) ? "Approve in your wallet" : "Paying for your pack";
}
