import type { PublicSessionView } from "./checkout/session";
import { unfinishedCheckout } from "./checkout/tokenJourney";
import type { PurchaseView } from "./purchaseView";

/**
 * Whether a Purchase already has its token checkout's banner, so Your Cards says it once: the checkout waits for a
 * step and holds this Purchase's payment, or (before the payment is seen) a Pack of the same kind still confirming.
 */
export function coveredByCheckout(sessions: readonly PublicSessionView[], p: PurchaseView): boolean {
  return sessions.some((s) => {
    if (!unfinishedCheckout(s)) return false;
    if (s.pack?.signature && p.signature) return s.pack.signature === p.signature;
    return s.confirming !== undefined && p.payment === "accepted" && s.confirming.code === p.packType;
  });
}
