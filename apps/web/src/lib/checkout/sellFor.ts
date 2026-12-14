import { tokenAmount } from "../tokenAmount";
import type { PackEligibility } from "../tokenPack/token";
import type { JourneyScreen } from "./tokenJourney";

/** Which Sell she pressed: the sale's USDC kept, or swapped into the token her Purchase came from. */
export type SellFor = "usdc" | "token";

/** A token amount in its base units. */
export type TokenUnits = { amount: bigint; decimals: number };

/**
 * The gold action on a token Purchase: sell the Card and get the token. `about` is the sale's worth in the token at
 * CoinGecko's price, when it has one. `simulated` on a network with no swap venue (devnet): the sale pays USDC, and the
 * sold screen states the USDC as what arrived and the token only as what it is worth.
 */
export type TokenSaleOffer = { symbol: string; about: TokenUnits; simulated: boolean };

/** Whether a token Purchase offers Sell for the token, and what it shows. */
export function tokenSaleOffer({
  destination,
  swapsHere,
  routeLive,
  symbol,
  worth,
}: {
  /** The token the Purchase came from; null for a USDC Purchase. */
  destination: string | null;
  /** Sales are swapped on this network (mainnet). */
  swapsHere: boolean;
  /** A swap route into the token is live right now. */
  routeLive: boolean;
  symbol: string | undefined;
  /** The sale's worth in the token at CoinGecko's price, as the server read it. */
  worth: { mint: string; decimals: number; amount: string } | undefined;
}): TokenSaleOffer | undefined {
  if (destination === null || !symbol) return undefined;
  // The button always says how much of the token: a token with no price has no Sell for it.
  const priced = worth?.mint === destination && worth.amount !== "0" ? worth : undefined;
  if (!priced) return undefined;
  const about = { amount: BigInt(priced.amount), decimals: priced.decimals };
  if (swapsHere) return routeLive ? { symbol, about, simulated: false } : undefined;
  return { symbol, about, simulated: true };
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

/**
 * What a sale into the token means, under the choices: none for a USDC Purchase (null), and none on devnet, where the
 * sold screen states the USDC paid.
 */
export function saleNote(
  destination: string | null | undefined,
  sale: TokenSaleOffer | undefined,
): string | undefined {
  if (destination == null) return undefined;
  if (sale?.simulated) return undefined;
  if (sale) return "Your wallet asks twice: the sale, then the swap. If the swap fails, you keep the USDC.";
  return "No swap into this token is available right now. You keep the USDC.";
}

/** A price read's amount in base units, as the screens count it. */
export function worthUnits(worth: { amount: string; decimals: number } | undefined): TokenUnits | undefined {
  return worth && { amount: BigInt(worth.amount), decimals: worth.decimals };
}

/** "Worth about 1,634,000 BONK": what a sale is worth in the token at CoinGecko's price; undefined without a price. */
export function worthLine(worth: TokenUnits | undefined, symbol: string): string | undefined {
  return worth && worth.amount > 0n
    ? `Worth about ${tokenAmount(worth.amount, worth.decimals, symbol)}`
    : undefined;
}

/** The amount under the gold Sell for the token: "about 1,634,000 BONK", the same on every network. */
export function saleAbout(sale: TokenSaleOffer): string {
  return `about ${tokenAmount(sale.about.amount, sale.about.decimals, sale.symbol)}`;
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
