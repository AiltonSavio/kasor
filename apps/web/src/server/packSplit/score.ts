import type { SplitScore } from "@/lib/packSplit/types";
import type { Decided, SplitView } from "./runner";

/**
 * Why a finished Split adds nothing to a community's score. No Split that can be opened carries a value the Vault
 * signed, so none is scored: a delivered Split with a known winner answers `value-unverified`.
 */
export function splitScore(view: SplitView, decided: Decided | undefined): SplitScore {
  if (view.state === "Reimbursed") return { unscored: "reimbursed" };
  if (!view.context?.mint) return { unscored: "no-page-context" };
  // The chain's own Done is a handover; a Paid Split needs the delivery it was confirmed with.
  const handedOver = view.state === "Done" || (view.state === "Paid" && !!decided?.deliverySignature);
  if (!decided?.card.address || !view.memo || !handedOver) return { unscored: "not-delivered" };
  const seat = view.answers[decided.answer];
  if (!seat?.holder || seat.refunded) return { unscored: "winner-unverified" };
  return { unscored: "value-unverified" };
}
