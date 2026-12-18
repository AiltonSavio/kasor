import type { VerdictsReport } from "@/server/tokenVerdicts";
import { NETWORK, NETWORKS } from "../config";
import type { TokenPackRow } from "../tokenPack/token";
import type { SwapQuote } from "../tokenSwap";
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

export function checkedInput(shown: VerdictsReport, mint: string, report: VerdictsReport) {
  const token = report.tokens.find((t) => t.mint === mint);
  const previous = shown.tokens.find((t) => t.mint === mint);
  if (
    !token ||
    token.verdict === "cant-pay" ||
    token.verdict !== previous?.verdict ||
    report.wallet !== shown.wallet ||
    report.short !== shown.short ||
    report.due !== shown.due
  )
    throw new Error("Your balance or token eligibility changed. Review a fresh quote before approving.");
  return token;
}

/** The wallet can approve a fresh route only on the spend and receive terms it reviewed. */
export function checkInputQuote(
  shown: { report: VerdictsReport; mint: string; quote: SwapQuote },
  report: VerdictsReport,
  quote: SwapQuote,
) {
  const token = checkedInput(shown.report, shown.mint, report);
  if (
    quote.spendMax > BigInt(token.amount) ||
    quote.receiveMin < BigInt(report.short) ||
    shown.quote.mode !== quote.mode ||
    shown.quote.spendMax !== quote.spendMax ||
    shown.quote.receiveMin !== quote.receiveMin ||
    !Number.isFinite(quote.impact) ||
    Math.round(quote.impact * 1000) !== Math.round(shown.quote.impact * 1000)
  )
    throw new Error("Your balance or swap quote changed. Review a fresh quote before approving.");
}
