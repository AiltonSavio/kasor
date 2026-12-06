import type { AppWallet } from "../wallet/types";
import type { Market, PmPick, PmSide } from "./market";
import { PLAY_SIGNATURE } from "./outside";
import { placeWorldBet, type Results } from "./worldBets";

export type PlacedBet = { placed: true; signature: string } | { placed: false; maybe: boolean };

/**
 * Places a bet on a market. A market of an outside Venue is a simulated bet in this browser: the wallet is never
 * asked to sign and nothing is sent. Only Kasor's own markets go to the wallet's own USDC bet.
 */
export async function placeBet(input: {
  market: Market;
  side: PmSide;
  amount: bigint;
  now: number;
  wallet: Pick<AppWallet, "address">;
  own: (pick: PmPick, amount: bigint) => Promise<PlacedBet>;
  pick?: PmPick;
  results?: Results;
  storage?: Pick<Storage, "getItem" | "setItem">;
}): Promise<PlacedBet> {
  const { market, side, amount } = input;
  if (market.outside) {
    const placed = placeWorldBet({
      owner: input.wallet.address,
      market,
      side,
      amount,
      now: input.now,
      results: input.results,
      storage: input.storage,
    });
    return placed.ok ? { placed: true, signature: PLAY_SIGNATURE } : { placed: false, maybe: false };
  }
  const pick = input.pick ?? {
    market: market.market,
    side,
    minimum: 0,
    title: market.title,
    end: market.end,
  };
  return input.own(pick, amount);
}
