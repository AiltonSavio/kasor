import type { PurchaseView } from "@/server/purchases/service";

/**
 * A payment that may have landed and is neither delivered nor resolved, as the purchase record tells it. The purchase
 * store refuses a second payment by the same rule (`unresolvedFor`), so the page offers nothing the server refuses.
 */
export const unresolvedPurchase = (p: PurchaseView) =>
  !p.resolution && (p.payment === "accepted" || (p.payment === "paid" && !p.card?.final));

/**
 * What a wallet's own purchase record holds back on a token page, in every tab and whatever the address names:
 * `unknown` until the record has answered (a read that failed is not "nothing owed"), else its unresolved payments.
 */
export type WalletHold = { known: false } | { known: true; unresolved: PurchaseView[] };

export function walletHold(
  wallet: string | undefined,
  purchases: readonly PurchaseView[] | undefined,
): WalletHold {
  if (!wallet) return { known: true, unresolved: [] };
  if (!purchases) return { known: false };
  return { known: true, unresolved: purchases.filter((p) => p.wallet === wallet && unresolvedPurchase(p)) };
}

/**
 * Why Rip is not offered for Pack `code`: the wallet's record is not known yet, or one of its payments stops it. A
 * payment holding the wallet lock, or one with no Pack type on record, stops every Pack; an older one stops only its
 * own Pack.
 */
export function ripHeld(hold: WalletHold, code: string): "unknown" | PurchaseView | undefined {
  if (!hold.known) return "unknown";
  return hold.unresolved.find((p) => p.locksWallet || p.packType === null || p.packType === code);
}
