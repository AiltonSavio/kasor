import type { CardChoices } from "../checkout/cardChoices";
import { type SellFor, saleNote, type TokenSaleOffer } from "../checkout/sellFor";
import { DECLINED } from "../rpcRetry";
import type { CheckoutState } from "./session";

export function declinedHold(notice: unknown, until?: number) {
  if (notice === DECLINED && until !== undefined)
    return `${DECLINED} Your Pack is held for you until ${new Date(until).toLocaleTimeString()}. Try again then.`;
}

export const REVIEW = "We are checking this transaction by hand. You do not need to approve it again.";
export const CHECKING_PAYMENT = "Checking your Pack payment. Your Card shows here once it lands.";
export const PACK_OPENING = "Your pack is paid for and opening. Your Card shows here in a moment.";
export const PRICE_RENEWED = "That price expired. Here is the current one.";
export const SWAP_DECLINED = "You declined in your wallet. Your USDC is still in it.";
export const SALE_DECLINED = "You declined in your wallet. You still hold the Card.";
export const USDC_STAYS = "Your USDC is still in your wallet.";
export const SWAP_NOT_LANDED = `The swap did not go through. ${USDC_STAYS} Get a fresh quote to try again.`;
export const QUOTE_EXPIRED = `The quote expired. ${USDC_STAYS} Get a fresh quote to swap.`;
export const NO_SECRET = "Connect the original wallet and sign a message to resume here.";
export const READING_CHECKOUT = "Reading your Pack's checkout…";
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
  saleNotice?: string;
};

export function saleWords(view: SaleView) {
  const { session, twoApprovals, choices, quote } = view;
  const { offer, finding } = view;
  const busy = view.busy;
  const selling = choices.kind === "selling" || choices.kind === "sold" || busy === "selling";
  const canDecide = choices.kind === "choose" && choices.canDecide && !view.wrongWallet;
  const noTokenSale = !finding && !offer && !selling && view.settled;
  return {
    swap: {
      quote: quote ? { ...quote.quote, validForSecs: view.seconds ?? quote.quote.validForSecs } : undefined,
      busy,
      paused: !!view.wrongWallet,
    },
    bar: {
      canDecide: canDecide && !busy,
      busy: selling ? ("selling" as const) : busy === "keeping" ? ("keeping" as const) : undefined,
      tokenSale: offer && {
        token: { symbol: offer.symbol, image: offer.image },
        ...offer.about,
        buyback: view.reviewedSale?.buyback,
        amount: view.reviewedSale?.amount ?? offer.about.amount,
      },
      forToken: session?.destination != null,
      noTokenSale,
      keepOffered: !finding && session?.state !== "kept",
      intent: view.pressed ? ("token" as const) : view.chosen,
      note:
        offer || noTokenSale
          ? saleNote(session?.destination, offer, twoApprovals, view.creatorCan)
          : undefined,
    },
    notice:
      view.wrongWallet ??
      (session?.swapUnverified && session.state !== "sold" ? REVIEW : undefined) ??
      view.notice ??
      view.saleNotice ??
      (choices.kind === "waiting"
        ? READING_CHECKOUT
        : session && !view.secret && choices.kind === "choose"
          ? NO_SECRET
          : undefined),
  };
}
