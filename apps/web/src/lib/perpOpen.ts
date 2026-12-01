/**
 * The perp trade a Loan pays for, opened right after the Draw: a real order on Phoenix on mainnet (ticket 68), practice at
 * the market's price on devnet. A trade that cannot be placed leaves the Loan open and the USDC in the Player's wallet.
 */
import type { Address } from "@solana/kit";
import type { Side } from "./borrow";
import { NETWORK } from "./config";
import type { MarketKey } from "./markets";
import type { PhoenixTradeOutcome } from "./phoenixTrade";
import { type FilledTrade, fillTrade, requestSimulatedTrade, type SimulatedTrade, saveTrade } from "./trade";

export type PerpChoiceTerms = { principal: bigint; market: MarketKey; side: Side; leverage: number };
type Choice = PerpChoiceTerms;

/** `retryTrade`: the order was refused, so trying it again cannot open a second position; absent when it may have filled. */
export type PerpOpenOutcome =
  | { ok: true; trade: SimulatedTrade }
  | { ok: true; betFailed: string; retryTrade?: { loanNumber: bigint; choice: Choice } };

export async function openPerpTrade(input: {
  wallet: Address;
  ref: { card: string; loanNumber: bigint };
  choice: Choice;
  now: number;
  /** Mainnet: places the order on Phoenix (phoenixTrade.ts with phoenixDeps.ts). */
  place: (order: { wallet: Address } & Choice) => Promise<PhoenixTradeOutcome>;
  /** Devnet: the market's price the practice trade fills at. */
  price: (market: MarketKey) => Promise<bigint>;
}): Promise<PerpOpenOutcome> {
  const { choice, ref, now } = input;
  const requested = requestSimulatedTrade({
    ...ref,
    market: choice.market,
    side: choice.side,
    leverage: choice.leverage,
    collateral: choice.principal,
    now,
  });
  if (NETWORK === "mainnet") {
    const placed = await input.place({ wallet: input.wallet, ...choice });
    if (!placed.ok) {
      if (!placed.maybe) {
        return { ok: true, betFailed: placed.message, retryTrade: { loanNumber: ref.loanNumber, choice } };
      }
      saveTrade({
        ...requested,
        simulated: false,
        phoenix: {
          owner: input.wallet,
          ...(placed.signature === undefined ? {} : { signature: placed.signature }),
          collateralBefore: placed.collateralBefore.toString(),
        },
      });
      return { ok: true, betFailed: placed.message };
    }
    const trade: FilledTrade = {
      ...fillTrade(requested, placed.position.entry, now),
      simulated: false,
      phoenix: {
        owner: input.wallet,
        signature: placed.signature,
        lots: placed.position.lots.toString(),
        collateralBefore: placed.collateralBefore.toString(),
        ...(placed.position.liquidation === undefined
          ? {}
          : { liquidation: placed.position.liquidation.toString() }),
      },
    };
    saveTrade(trade);
    return { ok: true, trade };
  }
  saveTrade(requested);
  try {
    const filled = fillTrade(requested, await input.price(choice.market), now);
    saveTrade(filled);
    return { ok: true, trade: filled };
  } catch {
    // the Card screen fills the order when it can read a price
    return { ok: true, trade: requested };
  }
}
