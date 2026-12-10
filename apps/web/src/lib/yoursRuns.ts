import type { PurchaseView } from "./purchaseView";

/** A Card on loan and the Cards its borrowed money ripped: shown together in Your Cards. */
export type Run = { loanCard: string; ripped: string[] };

type Bought = Pick<PurchaseView, "payment" | "fundedBy"> & {
  card?: Pick<NonNullable<PurchaseView["card"]>, "address" | "final">;
};

/**
 * Each open Loan whose borrowed money paid for packs, with the Cards those packs delivered. A purchase's link to its
 * Loan is the browser's word, so only a pack paid for and delivered counts, and only while that same Loan is open.
 */
export function runsOf(
  purchases: readonly Bought[],
  openLoans: readonly { card: string; loanNumber: bigint }[],
): Run[] {
  return openLoans.flatMap(({ card, loanNumber }) => {
    const ripped = purchases.flatMap((p) =>
      p.payment === "paid" &&
      p.card?.final &&
      p.fundedBy?.card === card &&
      p.fundedBy.loanNumber === String(loanNumber)
        ? [p.card.address]
        : [],
    );
    return ripped.length > 0 ? [{ loanCard: card, ripped }] : [];
  });
}
