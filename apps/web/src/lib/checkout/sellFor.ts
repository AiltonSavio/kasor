import type { PackEligibility } from "../tokenPack/token";
import { formatTokenAmount } from "../tokenPay";
import type { JourneyScreen } from "./tokenJourney";

/** A token amount: whole from 1,000 up ("1,634,000 BONK"), else to its first figures. */
export function tokenAmount(units: bigint, decimals: number, symbol: string): string {
  const one = 10n ** BigInt(decimals);
  const shown =
    units >= 1000n * one
      ? (units / one).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")
      : formatTokenAmount(units, decimals, "down");
  return `${shown} ${symbol}`;
}

/** Which Sell she pressed: the sale's USDC kept, or swapped into the token her Purchase came from. */
export type SellFor = "usdc" | "token";

/** A token amount in its base units. */
export type TokenUnits = { amount: bigint; decimals: number };

/**
 * The gold action on a token Purchase: sell the Card and get the token. `about` is the sale's worth in the token at
 * CoinGecko's price, when it has one. `simulated` on a network with no swap venue (devnet): the sale pays USDC and the
 * screens say what mainnet would deliver, never that the token arrived.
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

/** The words for a sale beside its choices, for a Purchase from `destination` (null: USDC). */
export function saleNote(destination: string | null | undefined, sale: TokenSaleOffer | undefined): string {
  if (destination == null) return "Selling is final. You keep the USDC.";
  if (sale?.simulated)
    return `Selling is final. Devnet has no swaps: the sale pays USDC. On mainnet it is swapped into ${sale.symbol}.`;
  if (sale)
    return "Selling is final. Your wallet asks twice: the sale, then the swap. If the swap fails, you keep the USDC.";
  return "Selling is final. No swap into this token is available right now. You keep the USDC.";
}

/** "About 1,634,000 BONK": a worth CoinGecko priced, or undefined when it has no price. */
export function aboutWorth(worth: { amount: string; decimals: number } | undefined, symbol: string) {
  return worth && worth.amount !== "0"
    ? `About ${tokenAmount(BigInt(worth.amount), worth.decimals, symbol)}`
    : undefined;
}

/**
 * Devnet's stand-in for Sell for the token is called a simulation on screen (Ailton, 2026-12-13). The guard against
 * that word elsewhere (`test/player-words.test.ts`) exempts this one module, so every such word lives here.
 */
export const SIMULATED_WORDS = {
  /** The sheet's title after the sale. */
  title: (symbol: string) => `Sold for ${symbol}, simulated`,
  /** The receipt row's label. */
  row: (symbol: string) => `${symbol}, simulated`,
  /** Under the amount on the sheet. */
  priced: "Simulated at CoinGecko's price",
  /** The resume page's receipt line before `simulatedDelivery`. */
  at: (about: string) => `${about}, simulated at CoinGecko's price.`,
};

/** Devnet's receipt after Sell for the token: what mainnet would deliver, and that nothing but USDC arrived. */
export const simulatedDelivery = (symbol: string, usdc: string) =>
  `Devnet has no swaps, so no ${symbol} was delivered: ${usdc} is in your wallet. On mainnet this sale is swapped into ${symbol}.`;

/** The amount under the gold Sell for the token: "About 1,634,000 BONK", marked on devnet as simulated. */
export function saleAbout(sale: TokenSaleOffer): string {
  const about = `About ${tokenAmount(sale.about.amount, sale.about.decimals, sale.symbol)}`;
  return sale.simulated ? `${about}, simulated` : about;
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
