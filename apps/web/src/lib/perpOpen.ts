import type { Address } from "@solana/kit";
import type { Side } from "./borrow";
import { NETWORK } from "./config";
import type { MarketKey } from "./markets";
import type { PhoenixTradeOutcome } from "./phoenixTrade";
import { type FilledTrade, fillTrade, requestSimulatedTrade, type SimulatedTrade, saveTrade } from "./trade";

export type PerpChoiceTerms = { principal: bigint; market: MarketKey; side: Side; leverage: number };
type Choice = PerpChoiceTerms;

export type PerpOpenOutcome =
  | { ok: true; trade: SimulatedTrade }
  | { ok: true; tradeFailed: string; retryTrade?: { loanNumber: bigint; choice: Choice } };

export async function openPerpTrade(input: {
  wallet: Address;
  ref: { card: string; loanNumber: bigint };
  choice: Choice;
  now: number;
  place: (order: { wallet: Address } & Choice) => Promise<PhoenixTradeOutcome>;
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
        return { ok: true, tradeFailed: placed.message, retryTrade: { loanNumber: ref.loanNumber, choice } };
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
      return { ok: true, tradeFailed: placed.message };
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
    return { ok: true, trade: requested };
  }
}
