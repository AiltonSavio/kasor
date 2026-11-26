/**
 * Where the money of a Card's sale went: the price it sold for, the part of it that repaid the Loan, and what was left for
 * the Player. A direct Sell has no Loan, so the Player received the whole price and nothing was repaid.
 */
export type SaleSplit = { price: bigint; repaid: bigint; received: bigint };

/** From what the sale record keeps: `received` always, `price` when the sale first repaid a Loan. */
export function saleSplit({ price, received }: { price?: bigint; received: bigint }): SaleSplit {
  if (price === undefined || price <= received) return { price: received, repaid: 0n, received };
  return { price, repaid: price - received, received };
}
