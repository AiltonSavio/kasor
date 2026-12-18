import type { VerdictsReport } from "@/server/tokenVerdicts";
import { NETWORK, NETWORKS } from "../config";
import type { TokenPackRow } from "../tokenPack/token";
import { impactWords, SWAP_RULES, type SwapQuote, SwapRefused, SwapShort } from "../tokenSwap";
import type { PublicSessionView } from "./session";

type Offer = Pick<TokenPackRow, "code" | "price">;
type Terms = { wallet?: string; mint: string; swaps: boolean };
type Order = Terms & {
  session: PublicSessionView;
  cost: bigint;
  offer: Offer;
};

/** USDC needs no output swap. The checkout server represents it with null. */
export const destinationOf = (mint: string) =>
  mint === NETWORKS.mainnet.usdcMint || mint === NETWORKS[NETWORK].usdcMint ? null : mint;

export const CHANGED = "The Pack or its terms changed. Review them before paying again.";
export const PREPARE_SLOW = "We could not check this Pack in time. Nothing was paid. Try again.";
/** How long a payment's checks before the wallet is asked may take. */
export const PREPARE_WAIT = { ms: 30_000 };
export const PREVIOUS_SWAP = "Check your previous swap before paying.";
export const NOT_ENOUGH_USDC = "There isn't enough USDC in this wallet to pay for the Pack.";
const NO_IMPACT = "This swap's price impact can't be read right now.";
export const BALANCE_CHANGED = "Your USDC balance changed. Review the payment options again.";

/**
 * Check the Pack the Player pressed, at its price, against the live offer: before an input swap, before paying and once
 * the wallet has answered. Odds and contents are not held: the page shows them as they are now.
 */
export function checkPayment(
  order: Order,
  fresh: Terms & {
    terms?: { price: bigint; inStock: boolean };
    offer?: Offer;
    /** Omitted only before the input swap, whose quote covers the shortfall. */
    balance?: bigint;
  },
) {
  const { session, offer, cost } = order;
  if (
    !fresh.wallet ||
    fresh.wallet !== session.wallet ||
    fresh.wallet !== order.wallet ||
    fresh.swaps !== order.swaps ||
    fresh.mint !== order.mint
  )
    throw new Error("Reconnect the original wallet and network to continue.");
  if (session.state !== "opened" || session.confirming)
    throw new Error("Check the status of your previous payment in Your Cards.");
  if (
    !session.packs.includes(offer.code) ||
    !fresh.terms?.inStock ||
    fresh.terms.price !== cost ||
    fresh.offer?.code !== offer.code ||
    fresh.offer.price !== offer.price ||
    BigInt(Math.round(fresh.offer.price * 1_000_000)) !== cost
  )
    throw new Error(CHANGED);
  if (fresh.balance !== undefined && fresh.balance < cost) throw new Error(NOT_ENOUGH_USDC);
}

/**
 * How far a quote taken at the press may be from the one shown and still go straight to the wallet: 3% more of her
 * token spent, or a 3% worse price. Three times the 1% slip the sheet states, so ordinary movement between sheet and
 * press never asks twice, and on a $12.20 gap the most that passes unannounced is about 37 cents.
 */
export const SPEND_REVIEW_PCT = 3n;

/**
 * The token as the wallet holds it now. What the sheet showed of it is not compared: a holding or a verdict that
 * moved is for the fresh quote to settle. Only a token that can no longer pay is refused, with its reason.
 */
export function payableInput(shown: VerdictsReport, mint: string, report: VerdictsReport) {
  if (report.wallet !== shown.wallet || report.due !== shown.due) throw new Error(CHANGED);
  const token = report.tokens.find((t) => t.mint === mint);
  if (!token) {
    const symbol = shown.tokens.find((t) => t.mint === mint)?.symbol ?? "this token";
    throw new SwapRefused(`This wallet no longer holds ${symbol}.`);
  }
  if (token.verdict === "cant-pay") throw new SwapRefused(token.reason);
  return token;
}

/**
 * Whether a quote taken at the press goes to the wallet. It is never compared for equality with the quote the sheet
 * showed: prices move between the two almost every time, and the wallet shows the final amounts before she approves.
 * It throws unless the fresh quote is sound on its own (it covers `need`, the wallet holds what it spends, its price
 * impact is inside the limit), and answers `review` only past `SPEND_REVIEW_PCT`. The price is compared as well as
 * the spend: a quote in the other swap mode can spend about the same for less USDC.
 */
export function freshQuoteStep(
  shown: SwapQuote,
  fresh: SwapQuote,
  wallet: { need: bigint; held: bigint },
): "wallet" | "review" {
  if (fresh.receiveMin < wallet.need) throw new SwapRefused("This swap does not cover the gap right now.");
  if (fresh.spendMax > wallet.held) throw new SwapShort(fresh.spendMax);
  if (!Number.isFinite(fresh.impact)) throw new SwapRefused(NO_IMPACT);
  if (fresh.impact > SWAP_RULES.maxImpact) throw new SwapRefused(impactWords(fresh.impact));
  const limit = 100n + SPEND_REVIEW_PCT;
  const spendsMore = fresh.spendMax * 100n > shown.spendMax * limit;
  const worsePrice = fresh.spendMax * shown.receiveMin * 100n > shown.spendMax * fresh.receiveMin * limit;
  return spendsMore || worsePrice ? "review" : "wallet";
}

/**
 * Whether a swap the wallet has just signed is still the one to send: the USDC held now does not pay for the Pack
 * alone, and with the least the swap pays it does.
 */
export function checkSwapCovers(due: bigint, usdc: bigint, receiveMin: bigint) {
  if (usdc >= due || usdc + receiveMin < due) throw new Error(BALANCE_CHANGED);
}
