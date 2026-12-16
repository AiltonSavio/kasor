import type { SellFor, TokenUnits } from "../checkout/sellFor";
import type { JourneyScreen } from "./journey";

/** A swap quote as the chain of one tap sees it: `id` tells one quote from the next. */
export type SwapTermsSeen = { id: number; inAmount: bigint; outAmount: bigint };

/** How far under what the button showed a quote may pay and still go to the wallet without a second tap. */
const SHORT_BPS = 500n;

/**
 * The next step of one tap on Sell for the token (or Sell for USDC) once its sale is final: ask the swap's quote, put
 * it to the wallet, or keep the USDC. "short": the quote pays more than 5% under what the button showed, so it waits
 * for her to read it. "wait": nothing runs by itself.
 */
export function afterSale({
  intent,
  journey,
  busy,
  quote,
  quoted,
  approved,
  shown,
}: {
  intent: SellFor | undefined;
  journey: JourneyScreen;
  busy: boolean;
  quote: SwapTermsSeen | undefined;
  /** A quote was asked since the tap: a refused or expired one is not asked again by itself. */
  quoted: boolean;
  /** The quote already put to the wallet by itself. */
  approved: number | undefined;
  /** What the button showed, and the USDC it was priced for. */
  shown: (TokenUnits & { usdc: bigint }) | undefined;
}): "quote" | "approve" | "keep-usdc" | "short" | "wait" {
  if (journey.kind !== "swap" || !journey.canDecide || journey.usdcKept || busy || !intent) return "wait";
  if (intent === "usdc") return "keep-usdc";
  if (!quote) return quoted ? "wait" : "quote";
  if (approved === quote.id || !shown || shown.usdc === 0n) return "wait";
  return shortSwap(shown, quote.inAmount, quote.outAmount) ? "short" : "approve";
}
export function shortSwap(shown: TokenUnits & { usdc: bigint }, input: bigint, pays: bigint) {
  if (shown.usdc <= 0n) return;
  const promised = (shown.amount * input) / shown.usdc;
  if (pays * 10000n < promised * (10000n - SHORT_BPS))
    return { pays, shown: promised, decimals: shown.decimals };
}
