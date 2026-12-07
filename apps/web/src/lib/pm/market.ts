import { capitalPhi, estimateSwapOutput, phi, phiInv, priceFromReserves } from "@pm-amm/sdk/math";

import { showsNeverShown } from "../playerWords";
import { placeSimulatedBet } from "../predict/sim";
import { eventFor } from "./events";
import lengths from "./lengths.json";
import networks from "./networks.json";
import type { OutsideMarket } from "./outside";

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
  seed?: number;
  /** Set on a market of an outside Venue (World, simulated): its prices come from there, not from a pool. */
  outside?: OutsideMarket;
};
export type PmPick = { market: string; side: PmSide; minimum: number; title: string; end: number };
export function fundingRoute(network: Network, loanMint: string, marketMint: string) {
  if (loanMint === marketMint && loanMint === (network === "devnet" ? DEV_LOAN : MAIN_USDC)) return "direct";
  throw new Error("This market takes a different currency from your Loan.");
}

export const sideWon = (side: PmSide, winner: number): boolean => winner === (side === "yes" ? 1 : 2);

const MIN_SECS = 43_200;
const QA_MIN_SECS = 600;
const MAX_SECS = 172_800;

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
  return (
    m.creator === creator &&
    !showsNeverShown(m.title) &&
    m.start <= now &&
    m.end > now &&
    duration >= (qa ? QA_MIN_SECS : MIN_SECS) &&
    duration <= (eventFor(m.market) ? lengths.eventMaxSecs : MAX_SECS) &&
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

export const openAt = (markets: readonly Market[], now: number) =>
  markets.filter((m) => m.end > now && !m.winner);

export const sidePrice = (m: Market, side: PmSide, now: number) =>
  m.outside
    ? (side === "yes" ? m.outside.yesUsd : m.outside.noUsd) / 1e6
    : side === "yes"
      ? yesPrice(m, now)
      : 1 - yesPrice(m, now);

export function yesPrice(m: Market, now: number) {
  if (m.outside) return m.outside.yesUsd / 1e6;
  const { yes, no, effective } = reserves(m, now);
  return priceFromReserves(yes, no, effective);
}

function outsideQuote(m: Market & { outside: OutsideMarket }, side: PmSide, micro: number, now: number) {
  const bet = placeSimulatedBet({
    market: {
      marketId: m.outside.marketId,
      closeTime: BigInt(m.end),
      yesPriceUsd: BigInt(m.outside.yesUsd),
      noPriceUsd: BigInt(m.outside.noUsd),
    },
    side,
    amount: BigInt(micro),
    now: BigInt(now),
    instant: true,
  });
  if (m.winner || now >= m.end || bet.contractsMicro <= 0n)
    throw new Error("This market cannot take that amount.");
  const payout = Number(bet.contractsMicro);
  return { price: Number(bet.priceUsd) / 1e6, fee: Number(bet.feeMicro), payout, minimum: payout };
}

export function marketQuote(m: Market, side: PmSide, micro: number, now: number) {
  if (m.outside) return outsideQuote({ ...m, outside: m.outside }, side, micro, now);
  if (!Number.isSafeInteger(micro) || micro <= 0 || m.liquidity <= 0 || now >= m.end || m.winner)
    throw new Error("This market cannot take that amount.");
  const { yes, no, effective } = reserves(m, now);
  const fee = Math.floor(micro * 0.02);
  const price = priceFromReserves(yes, no, effective);
  const payout = Math.floor(estimateSwapOutput(yes, no, effective, micro - fee, side).output);
  if (!Number.isSafeInteger(payout) || payout <= 0) throw new Error("A payout is unavailable.");
  return { price: side === "yes" ? price : 1 - price, fee, payout, minimum: Math.floor(payout * 0.99) };
}
