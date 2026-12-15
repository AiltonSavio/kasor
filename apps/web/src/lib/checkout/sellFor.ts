import type { PackEligibility } from "../tokenPack/token";
import type { JourneyScreen } from "./tokenJourney";

/** Which Sell she pressed: the sale's USDC kept, or swapped into the token her Purchase came from. */
export type SellFor = "usdc" | "token";

/** A token amount in its base units. */
export type TokenUnits = { amount: bigint; decimals: number };

/** `about`: the sale's worth in the token, which the gold button names. */
export type TokenSaleOffer = { symbol: string; image?: string; about: TokenUnits };

/** Whether a token Purchase offers Sell for the token, and what it shows. */
export function tokenSaleOffer({
  destination,
  swapsHere,
  routeLive,
  symbol,
  image,
  worth,
}: {
  /** The token the Purchase came from; null for a USDC Purchase. */
  destination: string | null;
  /** Sales are swapped on this network (mainnet). */
  swapsHere: boolean;
  /** A swap route into the token is live right now. */
  routeLive: boolean;
  symbol: string | undefined;
  image?: string;
  /** The sale's worth in the token at CoinGecko's price, as the server read it. */
  worth: { mint: string; decimals: number; amount: string } | undefined;
}): TokenSaleOffer | undefined {
  if (destination === null || !symbol) return undefined;
  // The button always says how much of the token: a token with no price has no Sell for it.
  const priced = worth?.mint === destination && worth.amount !== "0" ? worth : undefined;
  if (!priced) return undefined;
  const about = { amount: BigInt(priced.amount), decimals: priced.decimals };
  return !swapsHere || routeLive ? { symbol, image, about } : undefined;
}

/**
 * Whether a swap of `usdc` into the token can run now, as the token's Pack read sees it: the server issues a quote only
 * while the token is still one Kasor sells a Pack for at that size (`swapBlocked`), and only where swaps run.
 */
export function swapRouteLive(
  report: { swapsLive: boolean; packs?: { eligibility: PackEligibility }[] } | undefined,
  usdc: bigint | undefined,
): boolean {
  if (!report?.swapsLive || !report.packs) return false;
  return report.packs.some(({ eligibility: e }) =>
    e.state === "available"
      ? true
      : e.state === "limited" &&
        (usdc === undefined || !e.unquotable || usdc <= BigInt(e.unquotable.aboveUsdc)),
  );
}

export const TWO_APPROVALS =
  "Two approvals: the sale, then the swap. If the swap fails you hold the USDC and can swap again.";

/**
 * What stands under a token Purchase's choices. A sale that is one approval needs no words: it sells and swaps, or
 * nothing happened. Only a sale that takes two says so.
 */
export function saleNote(
  destination: string | null | undefined,
  sale: TokenSaleOffer | undefined,
  twoApprovals: boolean,
): string | undefined {
  if (destination == null) return undefined;
  if (sale) return twoApprovals ? TWO_APPROVALS : undefined;
  return "No swap into this token is available right now. You keep the USDC.";
}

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
  const promised = (shown.amount * quote.inAmount) / shown.usdc;
  return quote.outAmount * 10_000n >= promised * (10_000n - SHORT_BPS) ? "approve" : "short";
}
