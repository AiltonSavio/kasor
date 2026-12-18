import type { PurchaseView } from "@/lib/purchaseView";

/**
 * A payment that may have landed and is neither delivered nor resolved, as the purchase record tells it. The purchase
 * store refuses a second payment by the same rule (`unresolvedFor`), so the page offers nothing the server refuses.
 */
export const unresolvedPurchase = (p: PurchaseView) =>
  !p.resolution && (p.payment === "accepted" || (p.payment === "paid" && !p.card?.final));

/** How long a recorded refund is shown on the token page. */
const REFUND_SHOWN_MS = 86_400_000;

/**
 * What a wallet's own purchase record holds back on a token page, in every tab and whatever the address names:
 * `unknown` until the record has answered (a read that failed is not "nothing owed"), else its unresolved payments and
 * the refunds recorded in the last day.
 */
export type WalletPayments =
  | { known: false }
  | { known: true; unresolved: PurchaseView[]; refunded: PurchaseView[] };

export function walletPayments(
  wallet: string | undefined,
  purchases: readonly PurchaseView[] | undefined,
  now: number,
): WalletPayments {
  if (!wallet) return { known: true, unresolved: [], refunded: [] };
  if (!purchases) return { known: false };
  const own = purchases.filter((p) => p.wallet === wallet);
  return {
    known: true,
    unresolved: own.filter(unresolvedPurchase),
    refunded: own.filter((p) => p.resolution === "refunded" && now - p.updatedAt < REFUND_SHOWN_MS),
  };
}

/**
 * Why Rip is not offered for Pack `code`: the wallet's record is not known yet, or one of its payments stops it. A
 * payment holding the wallet lock, or one with no Pack type on record, stops every Pack; an older one stops only its
 * own Pack.
 */
export function ripStopped(payments: WalletPayments, code: string): "unknown" | PurchaseView | undefined {
  if (!payments.known) return "unknown";
  return payments.unresolved.find((p) => p.locksWallet || p.packType === null || p.packType === code);
}
