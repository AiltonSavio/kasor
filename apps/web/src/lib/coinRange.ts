import type { CoinRange } from "@/server/coins/coinRange";

export type CoinRangeView = CoinRange | { state: "failed"; words: string };

export const COIN_WORDS = {
  notAddress: "That is not a Solana address.",
  unavailable: "CoinGecko can't be read right now. Try again in a minute.",
};
