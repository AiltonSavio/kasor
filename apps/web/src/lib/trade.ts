import type { Side } from "./borrow";

/** A simulated devnet trade: no order exists anywhere. It is entered and marked at a public SOL price. */
export type SimulatedTrade = {
  simulated: true;
  card: string;
  side: Side;
  leverage: number;
  /** USDC base units drawn: the collateral. */
  collateral: bigint;
  /** Entry price in USD micro-units (1e6). */
  entryPrice: bigint;
  openedAt: number;
};

const MICRO = 1_000_000;

export function parseCoinbasePrice(body: unknown): bigint {
  const amount = (body as { data?: { amount?: unknown } })?.data?.amount;
  const price = typeof amount === "string" ? Number(amount) : Number.NaN;
  if (!Number.isFinite(price) || price <= 0) throw new Error("The SOL price source returned no price");
  return BigInt(Math.round(price * MICRO));
}

/** The live SOL/USD price from Coinbase's public spot endpoint (it answers with CORS `*`). */
export async function fetchSolPrice(): Promise<bigint> {
  const res = await fetch("https://api.coinbase.com/v2/prices/SOL-USD/spot");
  if (!res.ok) throw new Error(`The SOL price source answered ${res.status}`);
  return parseCoinbasePrice(await res.json());
}

export function openSimulatedTrade(input: {
  card: string;
  side: Side;
  leverage: number;
  collateral: bigint;
  entryPrice: bigint;
  now: number;
}): SimulatedTrade {
  return {
    simulated: true,
    card: input.card,
    side: input.side,
    leverage: input.leverage,
    collateral: input.collateral,
    entryPrice: input.entryPrice,
    openedAt: input.now,
  };
}

export type Mark = { pnl: bigint; value: bigint; liquidationPrice: bigint };

/** Profit or loss, position value and liquidation price of a trade at `price`, in USDC base units / USD micro-units. */
export function markTrade(trade: SimulatedTrade, price: bigint): Mark {
  const size = trade.collateral * BigInt(trade.leverage);
  const direction = trade.side === "long" ? 1n : -1n;
  const pnl = (direction * size * (price - trade.entryPrice)) / trade.entryPrice;
  const leverage = BigInt(trade.leverage);
  // The position is liquidated when the loss reaches the collateral: a move of 1/leverage against the entry.
  const move = (trade.entryPrice * 1n) / leverage;
  const liquidationPrice = trade.side === "long" ? trade.entryPrice - move : trade.entryPrice + move;
  return { pnl, value: size + pnl, liquidationPrice };
}

const KEY = (card: string) => `card-margin:simulated-trade:${card}`;

type Stored = Omit<SimulatedTrade, "collateral" | "entryPrice"> & { collateral: string; entryPrice: string };

export function saveTrade(trade: SimulatedTrade): void {
  try {
    const stored: Stored = {
      ...trade,
      collateral: trade.collateral.toString(),
      entryPrice: trade.entryPrice.toString(),
    };
    localStorage.setItem(KEY(trade.card), JSON.stringify(stored));
  } catch {
    // storage can be blocked; the trade is then not remembered
  }
}

export function loadTrade(card: string): SimulatedTrade | undefined {
  try {
    const raw = localStorage.getItem(KEY(card));
    if (!raw) return undefined;
    const s = JSON.parse(raw) as Stored;
    return { ...s, collateral: BigInt(s.collateral), entryPrice: BigInt(s.entryPrice) };
  } catch {
    return undefined;
  }
}
