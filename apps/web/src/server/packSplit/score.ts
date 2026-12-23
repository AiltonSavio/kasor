import { seatToken } from "@/lib/packSplit/seatToken";
import type { SplitScore } from "@/lib/packSplit/types";
import { type Decided, orderOf, type SplitView } from "./runner";

/** What a finished Split adds to its community's score, or why it adds nothing. Only a value the Vault signed is scored. */
export function splitScore(view: SplitView, decided: Decided | undefined): SplitScore {
  if (view.state === "Reimbursed") return { unscored: "reimbursed" };
  if (!view.context?.mint) return { unscored: "no-page-context" };
  // The chain's own Done is a handover; a Paid Split needs the delivery it was confirmed with.
  const handedOver = view.state === "Done" || (view.state === "Paid" && !!decided?.deliverySignature);
  if (!decided?.card.address || !view.memo || !handedOver) return { unscored: "not-delivered" };
  const seat = view.answers[decided.answer];
  if (!seat?.holder || seat.refunded) return { unscored: "winner-unverified" };
  const mint = seatToken(view, decided.answer);
  if (!mint) return { unscored: "seat-token-unread" };
  const { value, deliverySignature, handover } = decided;
  if (!value || !deliverySignature || !handover) return { unscored: "value-unverified" };
  return {
    scored: {
      mint,
      winner: seat.holder,
      insuredValueCents: value.cents,
      order: orderOf(view.memo),
      delivery: deliverySignature,
      handover,
    },
  };
}
