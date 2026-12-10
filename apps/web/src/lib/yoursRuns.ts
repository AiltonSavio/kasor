import type { PurchaseView } from "./purchaseView";

/** A Card on loan and the Cards its borrowed money ripped, in order, the first Card first: shown together in Your Cards. */
export type Run = { cards: string[] };

type Bought = Pick<PurchaseView, "payment" | "fundedBy"> & {
  card?: Pick<NonNullable<PurchaseView["card"]>, "address" | "final">;
};

/**
 * The runs of the Player's open Loans: each open Loan whose borrowed money paid for packs, with the Cards those packs
 * delivered. A Card such a pack delivered that has an open Loan of its own carries its run on, so a chain is one run.
 * A purchase's link to its Loan is the browser's word, so only a pack paid for and delivered counts, and only while
 * that same Loan is open.
 */
export function runsOf(
  purchases: readonly Bought[],
  openLoans: readonly { card: string; loanNumber: bigint }[],
): Run[] {
  const rippedBy = new Map(
    openLoans.map(({ card, loanNumber }) => [
      card,
      purchases.flatMap((p) =>
        p.payment === "paid" &&
        p.card?.final &&
        p.fundedBy?.card === card &&
        p.fundedBy.loanNumber === String(loanNumber)
          ? [p.card.address]
          : [],
      ),
    ]),
  );
  const ripped = new Set([...rippedBy.values()].flat());
  const along = (card: string, seen: Set<string>): string[] => {
    if (seen.has(card)) return [];
    seen.add(card);
    return [card, ...(rippedBy.get(card) ?? []).flatMap((next) => along(next, seen))];
  };
  return openLoans.flatMap(({ card }) => {
    if (ripped.has(card) || (rippedBy.get(card) ?? []).length === 0) return [];
    return [{ cards: along(card, new Set()) }];
  });
}
