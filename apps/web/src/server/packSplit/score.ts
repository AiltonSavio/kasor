import type { SplitScore } from "@/lib/packSplit/types";
import { quotedAnswer } from "./answers";
import type { Confirmation, SplitView } from "./runner";

/**
 * The chain reader attaches the opening record's context only after recordMatches.
 * onConfirmed supplies the Paid view and the handover that landed, before the account closes.
 */
export function splitScore(view: SplitView, confirmed: Confirmation | undefined): SplitScore {
  if (view.state === "Reimbursed") return { unscored: "reimbursed" };
  if (!view.context?.mint) return { unscored: "no-page-context" };
  if (view.state !== "Paid" || !confirmed?.deliverySignature || !confirmed.card.address || !view.memo)
    return { unscored: "not-delivered" };
  const { answer, quote } = confirmed;
  const seat = view.answers[answer];
  if (!seat?.holder || seat.refunded) return { unscored: "winner-unverified" };

  // Only value questions verify a Quote. One cent is 10,000 USDC base units,
  // cancelling the program's factor of 10,000 in price_in_answer.
  if (
    (view.question !== "tier" && view.question !== "beat-the-pack") ||
    !quote ||
    !/^\d+$/.test(quote.price) ||
    !Number.isInteger(view.buybackBps) ||
    view.buybackBps < 1 ||
    view.buybackBps > 10000
  )
    return { unscored: "value-unverified" };
  const price = BigInt(quote.price);
  const bps = BigInt(view.buybackBps);
  const cents = Number(price / bps);
  if (price % bps !== 0n || !Number.isSafeInteger(cents)) return { unscored: "value-unverified" };
  if (
    view.bounds.length !== view.answers.length ||
    quotedAnswer(price, view.buybackBps, view.bounds) !== answer
  )
    return { unscored: "winner-unverified" };
  return {
    scored: {
      mint: view.context.mint,
      split: view.address,
      winner: seat.holder,
      card: confirmed.card.address,
      insuredValueCents: cents,
      memo: view.memo,
      delivery: confirmed.deliverySignature,
    },
  };
}
