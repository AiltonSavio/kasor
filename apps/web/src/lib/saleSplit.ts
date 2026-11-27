import { formatUsdc } from "./money";

const CENT = 10_000n;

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

/**
 * The three lines as the Player reads them, in whole cents that add up: the price and what the Player receives are rounded down,
 * and the repayment is the difference between those two shown figures. A $73 sale that repays 13.8168 USDC reads $73, −$13.82 and
 * $59.18, and the 59.1832 USDC that reaches the wallet is never less than the figure shown.
 */
export function saleSplitText(split: SaleSplit): { price: string; repaid: string; received: string } {
  const price = (split.price / CENT) * CENT;
  const received = (split.received / CENT) * CENT;
  return { price: formatUsdc(price), repaid: formatUsdc(price - received), received: formatUsdc(received) };
}

/** What a Card sold at `price` leaves after `owed` is repaid; never below zero. */
export function saleProceeds(price: bigint, owed: bigint): SaleSplit {
  const received = price > owed ? price - owed : 0n;
  return { price, repaid: price - received, received };
}
