import type { Side } from "./borrow";
import { type LoanRef, loanKey, rememberLastLoan } from "./loanRef";
import { MARKETS, type MarketKey, marketOf } from "./markets";

export type TradeStatus = "requested" | "open" | "closed";

export type SimulatedTrade = {
  simulated: boolean;
  phoenix?: {
    owner: string;
    signature?: string;
    lots?: string;
    liquidation?: string;
    collateralBefore?: string;
    close?: string;
    liquidated?: boolean;
    left?: string;
    sent?: { amount: string; at: number };
    returned?: string;
    withdraw?: string;
  };
  card: string;
  loanNumber: bigint;
  market: MarketKey;
  side: Side;
  leverage: number;
  collateral: bigint;
  status: TradeStatus;
  requestedAt: number;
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

export function liquidationPriceOf(side: Side, leverage: number, entry: bigint): bigint {
  const move = entry / BigInt(leverage);
  return side === "long" ? entry - move : entry + move;
}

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

export type Mark = { pnl: bigint; value: bigint; liquidationPrice: bigint | undefined };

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

type Stored = Omit<SimulatedTrade, "collateral" | "entryPrice" | "exitPrice" | "market" | "loanNumber"> & {
  market?: string;
  loanNumber?: string;
  collateral: string;
  entryPrice?: string;
  exitPrice?: string;
};

export function saveTrade(trade: SimulatedTrade, storage?: Pick<Storage, "setItem">): void {
  try {
    const stored: Stored = {
      ...trade,
      loanNumber: trade.loanNumber.toString(),
      collateral: trade.collateral.toString(),
      entryPrice: trade.entryPrice?.toString(),
      exitPrice: trade.exitPrice?.toString(),
    };
    const into = storage ?? localStorage;
    into.setItem(loanKey("simulated-trade", trade), JSON.stringify(stored));
    rememberLastLoan({ card: trade.card, loanNumber: trade.loanNumber }, into);
  } catch {}
}

export function parseStoredTrade(raw: string): SimulatedTrade {
  const s = JSON.parse(raw) as Stored & { openedAt?: number };
  return {
    ...s,
    loanNumber: s.loanNumber === undefined ? 0n : BigInt(s.loanNumber),
    market: marketOf(s.market).key,
    collateral: BigInt(s.collateral),
    entryPrice: s.entryPrice === undefined ? undefined : BigInt(s.entryPrice),
    exitPrice: s.exitPrice === undefined ? undefined : BigInt(s.exitPrice),
    status: s.status ?? "open",
    requestedAt: s.requestedAt ?? s.openedAt ?? 0,
  };
}

export function loadTrade(ref: LoanRef, storage?: Pick<Storage, "getItem">): SimulatedTrade | undefined {
  try {
    const raw = (storage ?? localStorage).getItem(loanKey("simulated-trade", ref));
    return raw ? parseStoredTrade(raw) : undefined;
  } catch {
    return undefined;
  }
}

export function realBack(trade: SimulatedTrade): bigint | undefined {
  if (trade.simulated || trade.status !== "closed" || !trade.phoenix) return undefined;
  const { returned, left } = trade.phoenix;
  if (returned === undefined && left === undefined) return undefined;
  return BigInt(returned ?? "0") + BigInt(left ?? "0");
}

export function isFilled(trade: SimulatedTrade): trade is FilledTrade {
  return trade.entryPrice !== undefined;
}
