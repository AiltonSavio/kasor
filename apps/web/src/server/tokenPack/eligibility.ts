// Whether a Pack can be opened for a destination token: one rule, `packEligibility`, judged from what CoinGecko says
// about the token, Kasor's stock reading of the Pack and the swap routes Jupiter quoted for buying the token with USDC.
// The server reads those facts (`read.ts`); this file only judges them.

import { NETWORKS } from "@/lib/config";
import { formatUsdc } from "@/lib/money";
import type { Pack } from "@/lib/packs";
import type { PackEligibility, TokenIdentity } from "@/lib/tokenPack/token";
import { isEstablished, type SafetyCheck, safetyProblem, THRESHOLDS } from "@/lib/tokenVerdict";
import { MARKET_TTL_MS } from "../coingecko";
import { EV_TOLERANCE, STOCK_TOLERANCE, type StockValues, stockIsCurrent } from "../packSplit/pricing";

/**
 * The limits a pair must pass, each an existing one reused:
 * - `freshMs`: a market price or a route quote older than CoinGecko's own market cache lifetime is not judged on.
 * - `maxImpact`: a route that would move the token's price more than paying with a token may (`THRESHOLDS.maxImpact`)
 *   fails at that size; Jupiter's quote says the impact (`quoteBuy`).
 * - `maxDivergence`: the route's price before its own impact may differ from CoinGecko's by as much as a swap may move
 *   it, no more; past that one of the two is wrong.
 * - `stockEvTolerance`, `stockCountTolerance`: a stock reading describes its Pack by Pack Split's rule
 *   (`stockIsCurrent`): every tier starts where it did, holds within 5% of the Cards it was read with, and the tier
 *   means give the Pack's stated value within 2%.
 * A token nobody traded in the last 24 hours (`volume24hUsd` 0) has a stale price, as Pack or Pump's stopped coins.
 */
export const TOKEN_PACK_LIMITS = {
  freshMs: MARKET_TTL_MS,
  maxImpact: THRESHOLDS.maxImpact,
  maxDivergence: THRESHOLDS.maxImpact,
  stockEvTolerance: EV_TOLERANCE,
  stockCountTolerance: STOCK_TOLERANCE,
} as const;

/**
 * A Pack list this old is rebuilt before a token's Packs are judged on it (`readFreshCatalogue`): it leaves the swap
 * quotes ten seconds before the list passes `freshMs` and the judgement refuses it.
 */
export const CATALOGUE_REFRESH_AGE_MS = TOKEN_PACK_LIMITS.freshMs - 10_000;

/** Float rounding must not move a pair across a limit it meets exactly. */
const EPSILON = 1e-9;
export const USDC_MINT = NETWORKS.mainnet.usdcMint;

export type TokenFacts = TokenIdentity & {
  /** `readAt` is when CoinGecko was asked: a kept answer is up to `freshMs` old. */
  market: { reserveUsd: number; priceUsd: number; volume24hUsd?: number; readAt: number };
  safety?: SafetyCheck;
};

/**
 * What the swap routes into the token could take when they were quoted. `upTo` is the largest USDC amount (base units)
 * whose route passed, 0 when none did; `refused` is the smallest that failed and why. Every successful quote is
 * checked against CoinGecko, including each Pack price.
 */
export type RouteReach =
  | { kind: "busy" }
  | {
      kind: "checked";
      at: number;
      quotes: { usdc: bigint; out: bigint; impact: number }[];
      upTo: bigint;
      incomplete?: boolean;
      refused?: { usdc: bigint; reason: string };
    };

const usdcOfCents = (cents: number) => BigInt(Math.round(cents)) * 10_000n;

export const packPrice = (pack: Pick<Pack, "price">) => usdcOfCents(pack.price * 100);

const share = (chance: number) => `${Number((chance * 100).toPrecision(2))}%`;

/** The USDC a Pack's sales can pay, in base units: its price, then each pullable tier's top Buyback Price, rising. */
export function saleSizes(pack: Pick<Pack, "price" | "buybackPct" | "tiers">): bigint[] {
  const tops = pack.tiers.filter((t) => t.odds > 0).map((t) => usdcOfCents(t.to * pack.buybackPct));
  return [...new Set([packPrice(pack), ...tops])].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Why no Pack can be judged for this token, if one can't. */
export function tokenProblem(
  token: TokenFacts,
  now: number,
  catalogueAt: number | undefined,
): string | undefined {
  if (catalogueAt === undefined || now - catalogueAt >= TOKEN_PACK_LIMITS.freshMs)
    return "Kasor can't read the Packs' stock right now, so none can be opened. Reload this page in a minute to check again.";
  const { market } = token;
  if (now - market.readAt >= TOKEN_PACK_LIMITS.freshMs)
    return `${token.symbol}'s price is over a minute old. Try again for a fresh one.`;
  if (market.volume24hUsd === undefined)
    return `Trading activity for ${token.symbol} can't be checked right now. Try again later.`;
  if (market.volume24hUsd <= 0)
    return `Nobody traded ${token.symbol} in the last 24 hours, so its price is out of date.`;
  if (token.mint === USDC_MINT) return undefined;
  if (!(market.reserveUsd > 0)) return `CoinGecko lists no liquidity for ${token.symbol}. Try again later.`;
  return isEstablished(token.mint) ? undefined : safetyProblem(token.safety, now, "receive");
}

/** Why a Pack's sales can't be judged: it is empty, or Kasor's reading of it is missing or no longer describes it. */
export function packProblem(pack: Pack, stock: StockValues | undefined): string | undefined {
  if (
    pack.unsupportedDistribution ||
    pack.price <= 0 ||
    pack.buybackPct <= 0 ||
    pack.buybackPct > 100 ||
    pack.tiers.some((t) => t.odds < 0 || (t.odds > 0 && (t.to <= 0 || t.to < t.from))) ||
    Math.abs(pack.tiers.reduce((sum, t) => sum + t.odds, 0) - 1) > EPSILON
  )
    return "This Pack's price, buyback terms or odds are incomplete. Try again later.";
  for (const tier of pack.tiers) {
    if (tier.odds <= 0) continue;
    if (tier.stock === undefined) return "One of this Pack's tiers has no stock count. Try again later.";
    if (tier.stock <= 0) return "One of this Pack's tiers is empty, so it can't be opened now.";
  }
  if (!stock) return "Kasor has not read what this Pack holds yet, so its sales can't be judged.";
  if (!stockIsCurrent(pack, stock))
    return "What this Pack holds changed since Kasor last read it, so its sales can't be judged until it is read again.";
  return undefined;
}

export function packEligibility(input: {
  token: TokenFacts;
  catalogueAt: number | undefined;
  pack: Pack;
  stock: StockValues | undefined;
  reach: RouteReach;
  /** USDC's price in dollars at CoinGecko, to set a route's USDC beside the token's dollar price. */
  usdcUsd: number;
  now: number;
}): PackEligibility {
  const { token, pack, reach, now } = input;
  const unavailable = (reason: string): PackEligibility => ({ state: "unavailable", reason });
  const problem = tokenProblem(token, now, input.catalogueAt) ?? packProblem(pack, input.stock);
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
  const sizes = saleSizes(pack);
  const largest = sizes[sizes.length - 1] ?? 0n;
  if (reach.incomplete && largest > reach.upTo)
    return unavailable("Some sale sizes still need a quote. Check again in a moment.");
  for (const { usdc, out, impact } of reach.quotes) {
    if (usdc > largest) continue;
    const atCoinGecko = ((Number(usdc) / 1e6) * input.usdcUsd) / token.market.priceUsd;
    const beforeImpact = Number(out) / 10 ** token.decimals / (1 - impact);
    if (Math.abs(atCoinGecko / beforeImpact - 1) > TOKEN_PACK_LIMITS.maxDivergence + EPSILON)
      return unavailable(
        `CoinGecko's price for ${token.symbol} and its best swap route disagree by over ${share(TOKEN_PACK_LIMITS.maxDivergence)}. Try again later.`,
      );
  }
  const price = packPrice(pack);
  if (price > reach.upTo)
    return unavailable(
      `A ${formatUsdc(price)} buy of ${token.symbol} can't be quoted. ${reach.refused?.reason ?? "No swap route can buy it with USDC right now."}`,
    );
  if (largest > reach.upTo) {
    const past = pack.tiers.filter((t) => t.odds > 0 && usdcOfCents(t.to * pack.buybackPct) > reach.upTo);
    const chance = Number(past.reduce((sum, t) => sum + t.odds, 0).toFixed(6));
    return {
      state: "limited",
      reason: `A pull that sells for over ${formatUsdc(reach.upTo)} can't be swapped into ${token.symbol} now (up to ${share(chance)} of pulls): you would keep that Card, or sell it for USDC.`,
      unquotable: { aboveUsdc: reach.upTo.toString(), chance },
    };
  }
  return {
    state: "available",
    reason: `Every pull's sale, up to ${formatUsdc(largest)}, can be swapped into ${input.token.symbol} now.`,
  };
}
