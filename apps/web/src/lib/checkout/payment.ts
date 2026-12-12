import type { VerdictsReport } from "@/server/tokenVerdicts";
import type { TokenPackRow } from "../tokenPack/token";
import type { SwapQuote } from "../tokenSwap";
import type { PublicSessionView } from "./session";

type Offer = Pick<TokenPackRow, "code" | "price" | "eligibility">;
type Terms = { wallet?: string; mint: string; swaps: boolean };
type Order = Terms & {
  session: PublicSessionView;
  cost: bigint;
  offer: Offer;
};

export const CHANGED = "The Pack or its terms changed. Review them before paying again.";

/** Check the terms the Player saw against the live offer, both before an input swap and before paying. */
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
    BigInt(Math.round(fresh.offer.price * 1_000_000)) !== cost ||
    fresh.offer.eligibility.state === "unavailable" ||
    fresh.offer.eligibility.state !== offer.eligibility.state ||
    fresh.offer.eligibility.reason !== offer.eligibility.reason
  )
    throw new Error(CHANGED);
  if (fresh.balance !== undefined && fresh.balance < cost)
    throw new Error("There isn't enough USDC in this wallet to pay for the Pack.");
}

/** The wallet can approve a fresh route only on the spend and receive terms it reviewed. */
export function checkInputQuote(
  shown: { report: VerdictsReport; mint: string; quote: SwapQuote },
  report: VerdictsReport,
  quote: SwapQuote,
) {
  const token = report.tokens.find((t) => t.mint === shown.mint);
  if (
    !token ||
    token.verdict === "cant-pay" ||
    report.wallet !== shown.report.wallet ||
    report.short !== shown.report.short ||
    report.due !== shown.report.due ||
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
