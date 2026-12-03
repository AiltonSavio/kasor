import type { PhoenixFill } from "../../phoenix";
import { phoenixLastFill } from "../../phoenix";
import { EMPTY_READS_TO_CLOSE, followPhoenixTrade } from "../../phoenixFollow";
import { phoenixLoanLines } from "../../phoenixWords";
import type { Candle } from "../../priceHistory";
import { isFilled, loadTrade, realBack, type SimulatedTrade, saveTrade } from "../../trade";
import { every, NOW, type Venue, type VenueCtx } from "../venue";
import { candlesDue, markAt, PRICE_EVERY_MS, points, readCandles, type TradeFacts } from "./trade";

type PhoenixFacts = TradeFacts & { emptyReads: number; balance?: bigint };
type Followed = { price: bigint; trader: unknown; fill?: PhoenixFill };

const ownerOf = (trade: SimulatedTrade) => trade.phoenix?.owner;
const owns = (trade: SimulatedTrade, ctx: Pick<VenueCtx, "viewer">) =>
  ownerOf(trade) !== undefined && ownerOf(trade) === ctx.viewer;
const big = (_key: string, value: unknown) => (typeof value === "bigint" ? value.toString() : value);

function shownMark(trade: SimulatedTrade, price: bigint | undefined) {
  const back = realBack(trade);
  if (back !== undefined) return { pnl: back - trade.collateral, value: back, liquidationPrice: undefined };
  return isFilled(trade) ? markAt(trade, price) : undefined;
}

/** A real perps trade on Phoenix, in the Player's own wallet. It can outlive its Loan. */
export const phoenix: Venue<"phoenix", SimulatedTrade, PhoenixFacts> = {
  key: "phoenix",
  recall: (ref, store) => {
    const trade = loadTrade(ref, store);
    return trade && !trade.simulated ? trade : undefined;
  },
  start: () => ({ candles: [], emptyReads: 0 }),
  looks: {
    follow: async (trade, facts, env): Promise<Followed> => {
      const owner = ownerOf(trade) ?? "";
      const [price, trader] = await Promise.all([
        env.reads.phoenix.mark(trade.market),
        env.reads.phoenix.trader(owner),
      ]);
      const fill =
        facts.emptyReads >= EMPTY_READS_TO_CLOSE - 1
          ? phoenixLastFill(
              await env.reads.phoenix.fills(owner, trade.market).catch(() => undefined),
              trade.market,
            )
          : undefined;
      return { price, trader, fill };
    },
    candles: readCandles,
    balance: (_trade, _facts, env, ctx) => env.reads.usdc(ctx.viewer ?? ""),
  },
  absorb(trade, facts, look, value, at) {
    if (look === "candles") return { stored: trade, facts: { ...facts, candles: value as Candle[] } };
    if (look === "balance") return { stored: trade, facts: { ...facts, balance: value as bigint } };
    const { price, trader, fill } = value as Followed;
    const followed = followPhoenixTrade(trade, trader, price, at, facts.emptyReads, fill);
    const changed = JSON.stringify(followed.trade, big) !== JSON.stringify(trade, big);
    return {
      stored: changed ? followed.trade : trade,
      facts: { ...facts, price, emptyReads: followed.emptyReads, ...(changed ? { changedAt: at } : {}) },
      save: changed,
    };
  },
  due(trade, facts, looked, ctx) {
    const closed = trade.status === "closed";
    return {
      follow: closed || !ownerOf(trade) ? undefined : every(PRICE_EVERY_MS, looked.follow, facts.changedAt),
      candles: candlesDue(trade, looked),
      balance: closed && owns(trade, ctx) && !looked.balance ? NOW : undefined,
    };
  },
  show: (trade, facts, ctx) => ({
    trade,
    price: facts.price,
    mark: shownMark(trade, facts.price),
    points: points(trade, facts, ctx.now),
    balance: facts.balance,
    owns: owns(trade, ctx),
  }),
  offers(trade, facts, ctx) {
    const owed = ctx.loan ? ctx.loan.principal + ctx.loan.fee : undefined;
    if (!phoenixLoanLines(trade, { owed, balance: facts.balance })?.action) return [];
    const left = trade.phoenix?.left === undefined ? undefined : BigInt(trade.phoenix.left);
    const expected = left ?? trade.collateral + (shownMark(trade, facts.price)?.pnl ?? 0n);
    const amount = expected > 0n ? expected : 0n;
    return [
      owns(trade, ctx)
        ? { exit: "close-trade", open: true, amount }
        : { exit: "close-trade", open: false, why: ctx.viewer ? "not-player" : "no-wallet", amount },
    ];
  },
  save: (trade, store) => saveTrade(trade, store),
};
