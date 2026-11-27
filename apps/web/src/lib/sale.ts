import type { CustodyQuote } from "./cc";
import { requestCustodyQuote } from "./draw";
import type { OpenLoan } from "./loans";
import { formatExact } from "./money";
import { type SaleSplit, saleProceeds, saleSplitText } from "./saleSplit";

/** Collector Crypt's Quote lives 600 seconds; one with less than this left is asked for again rather than signed. */
export const SALE_QUOTE_MARGIN_SECONDS = 45;

/**
 * What giving up a Card would do, worked out from Collector Crypt's own signed Quote before anything is signed: the price it
 * pays, the Loan that price repays, and what is left for the Player. The sale that follows sends this same Quote, so the
 * price on the screen is the price of the sale.
 */
export type SaleOffer = {
  quote: CustodyQuote;
  split: SaleSplit;
  /** Unix seconds after which the Quote can no longer be used. */
  expiresAt: number;
};

export function saleOffer(loan: Pick<OpenLoan, "principal" | "fee">, quote: CustodyQuote): SaleOffer {
  return {
    quote,
    split: saleProceeds(BigInt(quote.price), loan.principal + loan.fee),
    expiresAt: quote.expiresAt,
  };
}

/** Asks Collector Crypt what it pays for the Loan's Card now, and what that leaves the Player. Nothing is signed. */
export async function prepareSale(loan: Pick<OpenLoan, "card" | "principal" | "fee">): Promise<SaleOffer> {
  return saleOffer(loan, await requestCustodyQuote(loan.card));
}

/** True when the Quote is too close to its end to sign a sale with. */
export function offerExpired(offer: Pick<SaleOffer, "expiresAt">, nowSeconds: number): boolean {
  return nowSeconds >= offer.expiresAt - SALE_QUOTE_MARGIN_SECONDS;
}

/** What the confirmation says, apart from the component so the words and the arithmetic can be tested without a browser. */
export function saleConfirmWords(split: SaleSplit): {
  rows: { label: string; value: string }[];
  received: string;
  yes: string;
  /** The exact amounts behind figures rounded to the cent, when a cent hides part of them. */
  exact?: string;
  note: string;
} {
  const text = saleSplitText(split);
  const wholeCents = split.repaid % 10_000n === 0n && split.received % 10_000n === 0n;
  return {
    rows: [
      { label: "Sale price", value: text.price },
      { label: "Loan repayment", value: `−${text.repaid}` },
    ],
    received: text.received,
    yes: split.received > 0n ? `Sell and receive ${text.received}` : "Sell the Card",
    exact: wholeCents
      ? undefined
      : `Exactly ${formatExact(split.repaid)} repays the Loan and ${formatExact(split.received)} reaches your wallet.`,
    note:
      split.received > 0n
        ? "Collector Crypt buys the Card at this price. It cannot be undone."
        : "The sale only covers the Loan, so nothing is left for you. It cannot be undone.",
  };
}

/**
 * Runs an action one at a time: a call made while one is in flight gets that one's promise, so a double tap on the last
 * button sends one sale. Once it has ended (either way) the next call runs again.
 */
export function singleFlight<A extends unknown[], T>(
  run: (...args: A) => Promise<T>,
): (...args: A) => Promise<T> {
  let flying: Promise<T> | undefined;
  return (...args: A) => {
    flying ??= run(...args).finally(() => {
      flying = undefined;
    });
    return flying;
  };
}
