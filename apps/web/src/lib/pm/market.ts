import { estimateSwapOutput, priceFromReserves } from "@pm-amm/sdk/math";

export const PROGRAM = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";
export const DEV_LOAN = "Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr";
export const DEV_MARKET = "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ";
export const MAIN_USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const GENESIS = {
  devnet: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
  mainnet: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
};
export type Network = keyof typeof GENESIS;
export type PmSide = "yes" | "no";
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
};
export type PmPick = { market: string; side: PmSide; minimum: number; title: string };
export function fundingRoute(network: Network, loanMint: string, marketMint: string) {
  if (loanMint === marketMint && loanMint === (network === "devnet" ? DEV_LOAN : MAIN_USDC)) return "direct";
  throw new Error("This market takes a different currency from your Loan.");
}

export function eligibleMarket(m: Market, creator: string, now: number) {
  const duration = m.end - m.start;
  // Operator supplies a wall-clock expiry; initialization takes a few seconds to land.
  return (
    m.creator === creator &&
    m.start <= now &&
    m.end > now &&
    duration >= 43200 &&
    duration <= 172800 &&
    m.liquidity > 0 &&
    m.winner === 0
  );
}

export function marketQuote(m: Market, side: PmSide, micro: number, now: number) {
  if (!Number.isSafeInteger(micro) || micro <= 0 || m.liquidity <= 0 || now >= m.end || m.winner)
    throw new Error("This market cannot take that amount.");
  const remaining = m.end - now;
  const effective = m.liquidity * Math.sqrt(remaining);
  const scale = Math.sqrt(remaining / Math.max(1, m.end - m.last));
  const yes = m.yes * scale;
  const no = m.no * scale;
  const fee = Math.floor(micro * 0.02);
  const price = priceFromReserves(yes, no, effective);
  const payout = Math.floor(estimateSwapOutput(yes, no, effective, micro - fee, side).output);
  if (!Number.isSafeInteger(payout) || payout <= 0) throw new Error("A payout is unavailable.");
  return { price: side === "yes" ? price : 1 - price, fee, payout, minimum: Math.floor(payout * 0.99) };
}
