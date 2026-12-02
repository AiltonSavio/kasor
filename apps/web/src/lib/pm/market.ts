import { capitalPhi, estimateSwapOutput, phi, phiInv, priceFromReserves } from "@pm-amm/sdk/math";

import { showsNeverShown } from "../playerWords";
import networks from "./networks.json";

export const PROGRAM = networks.program;
export const DEV_LOAN = networks.devnet.loanMint;
export const DEV_MARKET = networks.devnet.sponsorMint;
export const MAIN_USDC = networks.mainnet.loanMint;
export const GENESIS = {
  devnet: networks.devnet.genesis,
  mainnet: networks.mainnet.genesis,
};
export type Network = keyof typeof GENESIS;
export type PmSide = "yes" | "no";
/** How a market is resolved: the rule in one sentence, where the data comes from, and a link anyone can open to check it. */
export type MarketRule = { text: string; source: string; verifyUrl: string };
export type Market = {
  market: string;
  creator: string;
  mint: string;
  title: string;
  start: number;
  end: number;
  last: number;
  liquidity: number;
  yes: number;
  no: number;
  winner: number;
  rule?: MarketRule;
  /** The Yes price the market opened at, from 0 to 1 (0.5 unless it was seeded elsewhere). */
  seed?: number;
};
/** `end`: when the market closes, in seconds. */
export type PmPick = { market: string; side: PmSide; minimum: number; title: string; end: number };
export function fundingRoute(network: Network, loanMint: string, marketMint: string) {
  if (loanMint === marketMint && loanMint === (network === "devnet" ? DEV_LOAN : MAIN_USDC)) return "direct";
  throw new Error("This market takes a different currency from your Loan.");
}

/** Whether `side` won a market whose result is `winner` (0 before a result, 1 YES, 2 NO, as the program stores it). */
export const sideWon = (side: PmSide, winner: number): boolean => winner === (side === "yes" ? 1 : 2);

/** The shortest market the app offers: twelve hours, or ten minutes for a QA market. */
const MIN_SECS = 43_200;
const QA_MIN_SECS = 600;

/**
 * Whether QA markets are offered: devnet only, with `NEXT_PUBLIC_PM_QA_MARKETS=on`, so a bet and its Claim can be tested on
 * a ten-minute market over already-complete data instead of waiting a day. Never on mainnet, whatever the setting.
 */
export function qaMarketsOn(network: Network, setting = process.env.NEXT_PUBLIC_PM_QA_MARKETS): boolean {
  return network === "devnet" && setting === "on";
}

export function eligibleMarket(
  m: Market,
  creator: string,
  now: number,
  { qa = false }: { qa?: boolean } = {},
) {
  const duration = m.end - m.start;
  // Operator supplies a wall-clock expiry; initialization takes a few seconds to land.
  return (
    m.creator === creator &&
    !showsNeverShown(m.title) &&
    m.start <= now &&
    m.end > now &&
    duration >= (qa ? QA_MIN_SECS : MIN_SECS) &&
    duration <= 172800 &&
    m.liquidity > 0 &&
    m.winner === 0
  );
}

function reserves(m: Market, now: number) {
  const remaining = m.end - now;
  const effective = m.liquidity * Math.sqrt(remaining);
  const scale = Math.sqrt(remaining / Math.max(1, m.end - m.last));
  const yes = m.yes * scale;
  const no = m.no * scale;
  return { yes, no, effective };
}

/**
 * A pool on the pm-AMM curve at a Yes price, `remaining` seconds before it closes and just accrued (for fixtures and tests):
 * with u = Φ⁻¹(price), the Yes reserve is L(φ(u) − u(1 − Φ(u))) and the No reserve L(uΦ(u) + φ(u)), so that
 * price = Φ((No − Yes) / L) and the invariant holds. Reserves off the curve quote payouts that no pool would pay.
 */
export function poolAt(price: number, liquidity: number, remaining: number, now: number) {
  const effective = liquidity * Math.sqrt(remaining);
  const u = phiInv(price);
  return {
    start: now - 3600,
    last: now,
    end: now + remaining,
    liquidity,
    yes: effective * (phi(u) - u * (1 - capitalPhi(u))),
    no: effective * (u * capitalPhi(u) + phi(u)),
  };
}

/** The markets still open at `now`: not ended and with no result. */
export const openAt = (markets: readonly Market[], now: number) =>
  markets.filter((m) => m.end > now && !m.winner);

/** A side's price at `now`, from 0 to 1. */
export const sidePrice = (m: Market, side: PmSide, now: number) =>
  side === "yes" ? yesPrice(m, now) : 1 - yesPrice(m, now);

export function yesPrice(m: Market, now: number) {
  const { yes, no, effective } = reserves(m, now);
  return priceFromReserves(yes, no, effective);
}

export function marketQuote(m: Market, side: PmSide, micro: number, now: number) {
  if (!Number.isSafeInteger(micro) || micro <= 0 || m.liquidity <= 0 || now >= m.end || m.winner)
    throw new Error("This market cannot take that amount.");
  const { yes, no, effective } = reserves(m, now);
  const fee = Math.floor(micro * 0.02);
  const price = priceFromReserves(yes, no, effective);
  const payout = Math.floor(estimateSwapOutput(yes, no, effective, micro - fee, side).output);
  if (!Number.isSafeInteger(payout) || payout <= 0) throw new Error("A payout is unavailable.");
  return { price: side === "yes" ? price : 1 - price, fee, payout, minimum: Math.floor(payout * 0.99) };
}
