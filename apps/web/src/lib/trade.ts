import type { Side } from "./borrow";
import { type LoanRef, loanKey, rememberLastLoan } from "./loanRef";
import { MARKETS, type MarketKey, marketOf } from "./markets";

export type TradeStatus = "requested" | "open" | "closed";

/**
 * The perp trade a Loan paid for. On devnet it is practice (`simulated`): no order exists anywhere. On mainnet it is a real
 * order on Phoenix, and `phoenix` holds what Phoenix answered. Either has three states: requested (sent, no price yet), open
 * (filled at an entry price) and closed (exited at an exit price).
 */
export type SimulatedTrade = {
  simulated: boolean;
  /**
   * A real Phoenix trade: the wallet whose main Phoenix account holds it, the open's signature, its size in lots and Phoenix's
   * liquidation price (USD micro-units). An order that may have gone through has only its owner (and signature) until Phoenix
   * shows the position. Numbers are decimal strings: `lots` in Phoenix base lots, `liquidation` in USD micro-units, the
   * amounts below in USDC base units.
   */
  phoenix?: {
    owner: string;
    signature?: string;
    lots?: string;
    liquidation?: string;
    /** What the main account held before the open's deposit: it stays on Phoenix when the trade's USDC comes back. */
    collateralBefore?: string;
    /** The Player's close, made from the Loan. */
    close?: string;
    /** Phoenix liquidated the position. */
    liquidated?: boolean;
    /** The trade's USDC still on Phoenix after it closed, when the withdraw did not go through. */
    left?: string;
    /** A withdraw whose answer was lost: what it asked for and when (ms). It may have landed, so it is not sent again soon. */
    sent?: { amount: string; at: number };
    /** What came back to the wallet, read from the withdraw's transaction, and that transaction. */
    returned?: string;
    withdraw?: string;
  };
  card: string;
  /** The Loan the trade was made with: a Card can back several Loans, one after another. */
  loanNumber: bigint;
  /** The perp market the trade follows. A trade remembered before markets existed has none and reads as the default. */
  market: MarketKey;
  side: Side;
  leverage: number;
  /** USDC base units drawn: the collateral. */
  collateral: bigint;
  status: TradeStatus;
  requestedAt: number;
  /** Entry price in USD micro-units (1e6); set when the order fills. */
  entryPrice?: bigint;
  filledAt?: number;
  exitPrice?: bigint;
  closedAt?: number;
};

const MICRO = 1_000_000;

export function parseCoinbasePrice(body: unknown): bigint {
  const amount = (body as { data?: { amount?: unknown } })?.data?.amount;
  const price = typeof amount === "string" ? Number(amount) : Number.NaN;
  if (!Number.isFinite(price) || price <= 0) throw new Error("The price source returned no price");
  return BigInt(Math.round(price * MICRO));
}

export function spotUrl(market: MarketKey): string {
  return `https://api.coinbase.com/v2/prices/${MARKETS[market].coinbaseProduct}/spot`;
}

/** The live price of a market in USD from Coinbase's public spot endpoint (it answers with CORS `*`). */
export async function fetchMarketPrice(market: MarketKey): Promise<bigint> {
  const res = await fetch(spotUrl(market));
  if (!res.ok) throw new Error(`The ${market} price source answered ${res.status}`);
  return parseCoinbasePrice(await res.json());
}

/** A trade with an entry price. */
export type FilledTrade = SimulatedTrade & { entryPrice: bigint };

export function requestSimulatedTrade(input: {
  card: string;
  loanNumber: bigint;
  market: MarketKey;
  side: Side;
  leverage: number;
  collateral: bigint;
  now: number;
}): SimulatedTrade {
  return {
    simulated: true,
    card: input.card,
    loanNumber: input.loanNumber,
    market: input.market,
    side: input.side,
    leverage: input.leverage,
    collateral: input.collateral,
    status: "requested",
    requestedAt: input.now,
  };
}

export function fillTrade(trade: SimulatedTrade, price: bigint, now: number): FilledTrade {
  return { ...trade, status: "open", entryPrice: price, filledAt: now };
}

export function closeTrade(trade: SimulatedTrade, price: bigint, now: number): FilledTrade {
  if (trade.entryPrice === undefined)
    throw new Error("A trade that never filled cannot be closed at a price");
  return { ...trade, status: "closed", exitPrice: price, closedAt: now, entryPrice: trade.entryPrice };
}

/** Request and fill in one step, for callers that already have the price. */
export function openSimulatedTrade(input: {
  card: string;
  loanNumber: bigint;
  market: MarketKey;
  side: Side;
  leverage: number;
  collateral: bigint;
  entryPrice: bigint;
  now: number;
}): FilledTrade {
  return fillTrade(requestSimulatedTrade(input), input.entryPrice, input.now);
}

/** The position is liquidated when the loss reaches the collateral: a move of 1/leverage against the entry. */
export function liquidationPriceOf(side: Side, leverage: number, entry: bigint): bigint {
  const move = entry / BigInt(leverage);
  return side === "long" ? entry - move : entry + move;
}

/** What a trade will look like if it fills at `price` now: entry, size and liquidation, from the same rule the live Card uses. */
export function tradeQuote(input: {
  side: Side;
  leverage: number;
  principal: bigint;
  price: bigint | undefined;
}): { entry: bigint; size: bigint; liquidation: bigint } | undefined {
  if (input.price === undefined) return undefined;
  return {
    entry: input.price,
    size: input.principal * BigInt(input.leverage),
    liquidation: liquidationPriceOf(input.side, input.leverage, input.price),
  };
}

/** `liquidationPrice` is undefined for a Phoenix position Phoenix reports no liquidation price for. */
export type Mark = { pnl: bigint; value: bigint; liquidationPrice: bigint | undefined };

/** Profit or loss, position value and liquidation price of a trade at `price`, in USDC base units / USD micro-units. */
export function markTrade(trade: FilledTrade, price: bigint): Mark {
  const size = trade.collateral * BigInt(trade.leverage);
  const direction = trade.side === "long" ? 1n : -1n;
  const pnl = (direction * size * (price - trade.entryPrice)) / trade.entryPrice;
  return {
    pnl,
    value: size + pnl,
    liquidationPrice: liquidationPriceOf(trade.side, trade.leverage, trade.entryPrice),
  };
}

/** Where an earlier build remembered a trade, per Card. */
const LEGACY_KEY = (card: string) => `card-margin:simulated-trade:${card}`;

type Stored = Omit<SimulatedTrade, "collateral" | "entryPrice" | "exitPrice" | "market" | "loanNumber"> & {
  market?: string;
  loanNumber?: string;
  collateral: string;
  entryPrice?: string;
  exitPrice?: string;
};

export function saveTrade(trade: SimulatedTrade): void {
  try {
    const stored: Stored = {
      ...trade,
      loanNumber: trade.loanNumber.toString(),
      collateral: trade.collateral.toString(),
      entryPrice: trade.entryPrice?.toString(),
      exitPrice: trade.exitPrice?.toString(),
    };
    localStorage.setItem(loanKey("simulated-trade", trade), JSON.stringify(stored));
    rememberLastLoan({ card: trade.card, loanNumber: trade.loanNumber });
  } catch {
    // storage can be blocked; the trade is then not remembered
  }
}

/** Reads a saved trade; one saved by the first build (no status) is an open trade, one saved per Card takes `loanNumber`. */
export function parseStoredTrade(raw: string, loanNumber?: bigint): SimulatedTrade {
  const s = JSON.parse(raw) as Stored & { openedAt?: number };
  return {
    ...s,
    loanNumber: s.loanNumber === undefined ? (loanNumber ?? 0n) : BigInt(s.loanNumber),
    market: marketOf(s.market).key,
    collateral: BigInt(s.collateral),
    entryPrice: s.entryPrice === undefined ? undefined : BigInt(s.entryPrice),
    exitPrice: s.exitPrice === undefined ? undefined : BigInt(s.exitPrice),
    status: s.status ?? "open",
    requestedAt: s.requestedAt ?? s.openedAt ?? 0,
  };
}

/**
 * The trade made with this Loan. A trade an earlier build remembered per Card is this Loan's only when it was requested after the
 * Loan was drawn (an older one belongs to an earlier Loan of the same Card); it is then moved to this Loan.
 */
export function loadTrade(ref: LoanRef): SimulatedTrade | undefined {
  try {
    const raw = localStorage.getItem(loanKey("simulated-trade", ref));
    if (raw) return parseStoredTrade(raw);
    const legacy = localStorage.getItem(LEGACY_KEY(ref.card));
    if (!legacy || ref.drawnAt === undefined) return undefined;
    const trade = parseStoredTrade(legacy, ref.loanNumber);
    if (trade.requestedAt < Number(ref.drawnAt) * 1000) return undefined;
    saveTrade(trade);
    localStorage.removeItem(LEGACY_KEY(ref.card));
    return trade;
  } catch {
    return undefined;
  }
}

/**
 * What a closed real trade gave back, in USDC base units: what reached the wallet, or what is left of it on Phoenix. Its result
 * against the collateral counts every fee. Undefined for practice and for a trade not settled yet.
 */
export function realBack(trade: SimulatedTrade): bigint | undefined {
  if (trade.simulated || trade.status !== "closed" || !trade.phoenix) return undefined;
  const { returned, left } = trade.phoenix;
  if (returned === undefined && left === undefined) return undefined;
  return BigInt(returned ?? "0") + BigInt(left ?? "0");
}

/** Whether a trade has an entry price to mark against. */
export function isFilled(trade: SimulatedTrade): trade is FilledTrade {
  return trade.entryPrice !== undefined;
}
