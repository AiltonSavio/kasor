import { yesPrice } from "./market";
import type { Position } from "./position";
import { marketClient } from "./settings";

export type PositionRead = {
  title: string;
  amount: number;
  winner: number;
  end: number;
  worth: number;
};

/** The market and this wallet's balance of the Position's side, read from Solana. */
export async function readPmPosition(
  position: Pick<Position, "market" | "owner" | "side">,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<PositionRead> {
  const [{ balance, readMarket }, { PublicKey }, c] = await Promise.all([
    import("./client"),
    import("@solana/web3.js"),
    marketClient(),
  ]);
  const key = new PublicKey(position.market);
  const m = await c.fetchMarket(key);
  if (!m) throw new Error("Market unavailable.");
  const amount = await balance(
    c,
    position.side === "yes" ? m.yesMint : m.noMint,
    new PublicKey(position.owner),
  );
  const market = readMarket(key, m);
  const winning = position.side === "yes" ? 1 : 2;
  // Keep the last tradable price until the market publishes its winner.
  const yes = yesPrice(market, Math.min(nowSeconds, market.end - 1));
  const price = position.side === "yes" ? yes : 1 - yes;
  return {
    title: market.title,
    amount,
    winner: m.winningSide,
    end: m.endTs.toNumber(),
    worth: market.winner ? (market.winner === winning ? amount : 0) : Math.floor(amount * price),
  };
}
