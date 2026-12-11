// Whether a Pack can be opened for a destination token: one rule, `packEligibility`, judged from what CoinGecko says
// about the token, Kasor's stock reading of the Pack and the swap routes Jupiter quoted for buying the token with USDC.
// The server reads those facts (`read.ts`); this file only judges them.

import { NETWORKS } from "@/lib/config";
import { type Pack, TIER_KEYS } from "@/lib/packs";
import type { PackEligibility, TokenIdentity } from "@/lib/tokenPack/token";
import { isEstablished, type SafetyCheck, safetyProblem, THRESHOLDS } from "@/lib/tokenVerdict";
import { MARKET_TTL_MS } from "../coingecko";
import { EV_TOLERANCE, type StockValues, stockMatchesEv } from "../packSplit/pricing";

/**
 * The limits a pair must pass, each an existing one reused (no new number was approved):
 * - `freshMs`: a market price or a route quote older than CoinGecko's own market cache lifetime is not judged on.
 * - `maxImpact`: a route that would move the token's price more than paying with a token may (`THRESHOLDS.maxImpact`)
 *   fails at that size; Jupiter's quote says the impact (`quoteBuy`).
 * - `maxDivergence`: the route's price before its own impact may differ from CoinGecko's by as much as a swap may move
 *   it, no more; past that one of the two is wrong.
 * - `stockEvTolerance`: a stock reading describes its Pack while its tier means give the Pack's stated value within the
 *   tolerance Pack Split prices by.
 * A token nobody traded in the last 24 hours (`volume24hUsd` 0) has a stale price, as Pack or Pump's stopped coins.
 */
export const TOKEN_PACK_LIMITS = {
  freshMs: MARKET_TTL_MS,
  maxImpact: THRESHOLDS.maxImpact,
  maxDivergence: THRESHOLDS.maxImpact,
  stockEvTolerance: EV_TOLERANCE,
} as const;

/** Float rounding must not move a pair across a limit it meets exactly. */
const EPSILON = 1e-9;
const USDC_MINT = NETWORKS.mainnet.usdcMint;

export type TokenFacts = TokenIdentity & {
  market?: { priceUsd: number; reserveUsd: number; volume24hUsd?: number; readAt: number };
  safety?: SafetyCheck;
};

/**
 * What the swap routes into the token could take when they were quoted. `upTo` is the largest USDC amount (base units)
 * whose route passed, 0 when none did; `refused` is the smallest that failed and why. `smallest` is the quote of the
 * smallest amount asked, the one the CoinGecko price is checked against.
 */
export type RouteReach =
  | { kind: "busy" }
  | {
      kind: "checked";
      at: number;
      smallest?: { usdc: bigint; out: bigint; impact: number };
      upTo: bigint;
      refused?: { usdc: bigint; reason: string };
    };

const usdcOfCents = (cents: number) => BigInt(Math.round(cents)) * 10_000n;

/** A whole-dollar amount without cents, any other with them. */
function dollars(usdc: bigint): string {
  const cents = Number(usdc / 10_000n);
  const digits = cents % 100 === 0 ? 0 : 2;
  return `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

const share = (chance: number) => `${Number((chance * 100).toPrecision(2))}%`;

/** The USDC a Pack's sales can pay, in base units: its price, then each pullable tier's top Buyback Price, rising. */
export function saleSizes(pack: Pick<Pack, "price" | "buybackPct" | "tiers">): bigint[] {
  const tops = pack.tiers.filter((t) => t.odds > 0).map((t) => usdcOfCents(t.to * pack.buybackPct));
  return [...new Set([usdcOfCents(pack.price * 100), ...tops])].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Why no Pack can be judged for this token, if one can't. */
export function tokenProblem(token: TokenFacts, now: number): string | undefined {
  if (token.mint === USDC_MINT) return undefined;
  const { market } = token;
  if (!market) return `No market prices ${token.symbol} right now. Try again later, or pick another token.`;
  if (now - market.readAt >= TOKEN_PACK_LIMITS.freshMs)
    return `${token.symbol}'s price is over a minute old. Try again for a fresh one.`;
  if (market.volume24hUsd !== undefined && market.volume24hUsd <= 0)
    return `Nobody traded ${token.symbol} in the last 24 hours, so its price is out of date.`;
  return isEstablished(token.mint) ? undefined : safetyProblem(token.safety, now, "receive");
}

/** Why a Pack's sales can't be judged: it is empty, or Kasor's reading of it is missing or no longer describes it. */
function packProblem(pack: Pack, stock: StockValues | undefined): string | undefined {
  const pullable = pack.tiers.filter((t) => t.odds > 0);
  if (pullable.some((t) => t.stock <= 0))
    return "One of this Pack's tiers is empty, so it can't be opened now.";
  if (!stock) return "Kasor has not read what this Pack holds yet, so its sales can't be judged.";
  const odds = TIER_KEYS.map((key) => pack.tiers.find((t) => t.key === key)?.odds ?? 0);
  const counted = pullable.every((t) => (stock.tiers[TIER_KEYS.indexOf(t.key)]?.n ?? 0) > 0);
  if (!counted || !stockMatchesEv(odds, stock, pack.ev))
    return "What this Pack holds changed since Kasor last read it. It is being read again: try again shortly.";
  return undefined;
}

export function packEligibility(input: {
  token: TokenFacts;
  pack: Pack;
  stock: StockValues | undefined;
  reach: RouteReach;
  /** USDC's price in dollars at CoinGecko, to set a route's USDC beside the token's dollar price. */
  usdcUsd: number;
  now: number;
}): PackEligibility {
  const { token, pack, reach, now } = input;
  const unavailable = (reason: string): PackEligibility => ({ state: "unavailable", reason });
  const problem = tokenProblem(token, now) ?? packProblem(pack, input.stock);
  if (problem) return unavailable(problem);
  if (token.mint === USDC_MINT)
    return { state: "available", reason: "A sale pays USDC already: nothing is swapped." };
  if (reach.kind === "busy")
    return unavailable(
      `The swap service is busy, so ${token.symbol}'s routes can't be checked now. Try again in a moment.`,
    );
  if (now - reach.at >= TOKEN_PACK_LIMITS.freshMs)
    return unavailable(
      `${token.symbol}'s swap routes were quoted over a minute ago. Try again for fresh ones.`,
    );
  if (reach.smallest && token.market) {
    const { usdc, out, impact } = reach.smallest;
    const atCoinGecko = ((Number(usdc) / 1e6) * input.usdcUsd) / token.market.priceUsd;
    const beforeImpact = Number(out) / 10 ** token.decimals / (1 - impact);
    if (Math.abs(beforeImpact / atCoinGecko - 1) > TOKEN_PACK_LIMITS.maxDivergence + EPSILON)
      return unavailable(
        `CoinGecko's price for ${token.symbol} and its best swap route disagree by over ${share(TOKEN_PACK_LIMITS.maxDivergence)}. Try again later.`,
      );
  }
  const price = usdcOfCents(pack.price * 100);
  if (price > reach.upTo)
    return unavailable(
      `A ${dollars(price)} buy of ${token.symbol} can't be quoted. ${reach.refused?.reason ?? "No swap route can buy it with USDC right now."}`,
    );
  const sizes = saleSizes(pack);
  const largest = sizes[sizes.length - 1] ?? 0n;
  if (largest > reach.upTo) {
    const past = pack.tiers.filter((t) => t.odds > 0 && usdcOfCents(t.to * pack.buybackPct) > reach.upTo);
    const chance = Number(past.reduce((sum, t) => sum + t.odds, 0).toFixed(6));
    return {
      state: "limited",
      reason: `A pull that sells for over ${dollars(reach.upTo)} can't be swapped into ${token.symbol} now (up to ${share(chance)} of pulls): you would keep that Card, or sell it for USDC.`,
      unquotable: { aboveUsdc: reach.upTo.toString(), chance },
    };
  }
  return {
    state: "available",
    reason: `Every pull's sale, up to ${dollars(largest)}, can be swapped into ${input.token.symbol} now.`,
  };
}
