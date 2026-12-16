import type { CardChoices } from "../checkout/cardChoices";
import { type SellFor, saleNote, type TokenSaleOffer } from "../checkout/sellFor";
import type { CheckoutState } from "./session";

export const SWAP_DECLINED = "You declined in your wallet. Your USDC is still in it.";
export const SALE_DECLINED = "You declined in your wallet. You still hold the Card.";
export const USDC_STAYS = "Your USDC is still in your wallet.";
export const SWAP_NOT_LANDED = `The swap did not go through. ${USDC_STAYS} Get a fresh quote to try again.`;
export const QUOTE_EXPIRED = `The quote expired. ${USDC_STAYS} Get a fresh quote to swap.`;
export const NO_SECRET = "Connect the original wallet and sign a message to resume here.";
export const RESUMED = "This checkout was resumed elsewhere. Sign again to continue here.";

/** The run together with this Card's cached offer and the other choices sharing its bar. */
export type SaleView = CheckoutState & {
  choices: CardChoices;
  offer?: TokenSaleOffer;
  settled: boolean;
  finding: boolean;
  secret: boolean;
  wrongWallet?: string;
  creatorCan?: string;
  chosen?: SellFor;
  otherBusy?: string;
  saleNotice?: string;
};

export function saleWords(view: SaleView) {
  const { session, twoApprovals, choices, quote } = view;
  const { offer, finding } = view;
  const busy = view.busy ?? view.otherBusy;
  const selling = choices.kind === "selling" || choices.kind === "sold" || busy === "selling";
  const canDecide = choices.kind === "choose" && choices.canDecide && !view.wrongWallet;
  return {
    swap: {
      quote: quote ? { ...quote.quote, validForSecs: view.seconds ?? quote.quote.validForSecs } : undefined,
      busy,
      paused: !!view.wrongWallet,
    },
    bar: {
      canDecide: canDecide && !busy,
      busy: selling ? ("selling" as const) : busy === "keeping" ? ("keeping" as const) : undefined,
      tokenSale: offer && { token: { symbol: offer.symbol, image: offer.image }, ...offer.about },
      forToken: session?.destination != null,
      noTokenSale: !finding && !offer && !selling && view.settled,
      keepOffered: !finding && session?.state !== "kept",
      intent: view.pressed ? ("token" as const) : view.chosen,
      note:
        selling && !offer ? undefined : saleNote(session?.destination, offer, twoApprovals, view.creatorCan),
    },
    notice:
      view.wrongWallet ??
      view.notice ??
      view.saleNotice ??
      (choices.kind === "waiting"
        ? "Reading your Pack's checkout…"
        : session && !view.secret && choices.kind === "choose"
          ? NO_SECRET
          : undefined),
  };
}
