import type { CustodyQuote } from "./cc";
import { requestCustodyQuote } from "./draw";
import type { OpenLoan } from "./loans";
import { formatExact } from "./money";
import { type SaleSplit, saleProceeds, saleSplitText } from "./saleSplit";

export const SALE_QUOTE_MARGIN_SECONDS = 45;

export type SaleOffer = {
  quote: CustodyQuote;
  split: SaleSplit;
  expiresAt: number;
};

export function saleOffer(loan: Pick<OpenLoan, "principal" | "fee">, quote: CustodyQuote): SaleOffer {
  return {
    quote,
    split: saleProceeds(BigInt(quote.price), loan.principal + loan.fee),
    expiresAt: quote.expiresAt,
  };
}

export async function prepareSale(loan: Pick<OpenLoan, "card" | "principal" | "fee">): Promise<SaleOffer> {
  return saleOffer(loan, await requestCustodyQuote(loan.card));
}

export function offerExpired(offer: Pick<SaleOffer, "expiresAt">, nowSeconds: number): boolean {
  return nowSeconds >= offer.expiresAt - SALE_QUOTE_MARGIN_SECONDS;
}

export function saleConfirmWords(split: SaleSplit): {
  rows: { label: string; value: string }[];
  received: string;
  yes: string;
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
