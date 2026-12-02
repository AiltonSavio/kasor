import { getBase58Encoder } from "@solana/kit";
import type { PmSide } from "./market";

/** The parts of a `getTransaction` answer (encoding "json") that a market's history reads. */
type RpcInstruction = { programIdIndex: number; accounts: number[]; data: string };
type TokenBalance = { accountIndex: number; uiTokenAmount: { amount: string } };
export type RpcTransaction = {
  blockTime: number | null;
  transaction: { signatures: string[]; message: { accountKeys: string[]; instructions: RpcInstruction[] } };
  meta: {
    err: unknown;
    loadedAddresses?: { writable: string[]; readonly: string[] };
    innerInstructions?: { index: number; instructions: RpcInstruction[] }[] | null;
    preTokenBalances?: TokenBalance[] | null;
    postTokenBalances?: TokenBalance[] | null;
  } | null;
} | null;

/** One swap on a market: who, which side, bought or sold, the USDC and shares that moved, and the Yes price it filled at. */
export type Trade = {
  signature: string;
  at: number;
  trader: string;
  side: PmSide;
  kind: "buy" | "sell";
  /** USDC paid in (a buy) or taken out (a sell), in base units. */
  usdc: number;
  /** Shares received (a buy) or given (a sell), in base units. */
  shares: number;
  /** The Yes price of the fill, before the fee, from 0 to 1. */
  yes: number;
};

/** `swap`'s discriminator in the pm-AMM program. */
const SWAP = [248, 198, 158, 145, 225, 117, 135, 200];
/** The swap's directions, in the program's order: only the four that move USDC are trades the screen shows. */
const DIRECTIONS: ({ side: PmSide; kind: "buy" | "sell" } | undefined)[] = [
  { side: "yes", kind: "buy" },
  { side: "no", kind: "buy" },
  { side: "yes", kind: "sell" },
  { side: "no", kind: "sell" },
  undefined,
  undefined,
];
/** The swap's fee: 2% of what goes in (a buy) or comes out (a sell). */
const FEE = 0.02;
/** Where the swap's accounts sit: signer, market, the trader's USDC, Yes and No token accounts. */
const ACCOUNT = { signer: 0, market: 1, collateral: 6, yes: 7, no: 8 } as const;

const base58 = getBase58Encoder();

/** A token account's balance change in the transaction, in base units. */
function moved(tx: NonNullable<RpcTransaction>, index: number | undefined): number {
  const find = (list: TokenBalance[] | null | undefined) =>
    Number(list?.find((b) => b.accountIndex === index)?.uiTokenAmount.amount ?? 0);
  return find(tx.meta?.postTokenBalances) - find(tx.meta?.preTokenBalances);
}

/** The market's trades from its transactions, oldest first: each successful swap on it that moved USDC. */
export function tradesFrom(transactions: RpcTransaction[], market: string, program: string): Trade[] {
  const trades: Trade[] = [];
  for (const tx of transactions) {
    if (!tx?.meta || tx.meta.err || tx.blockTime == null) continue;
    const keys = [
      ...tx.transaction.message.accountKeys,
      ...(tx.meta.loadedAddresses?.writable ?? []),
      ...(tx.meta.loadedAddresses?.readonly ?? []),
    ];
    const instructions = [
      ...tx.transaction.message.instructions,
      ...(tx.meta.innerInstructions ?? []).flatMap((group) => group.instructions),
    ];
    for (const ix of instructions) {
      if (keys[ix.programIdIndex] !== program || keys[ix.accounts[ACCOUNT.market] ?? -1] !== market) continue;
      const data = base58.encode(ix.data);
      if (data.length < 25 || SWAP.some((byte, i) => data[i] !== byte)) continue;
      const direction = DIRECTIONS[data[8] ?? -1];
      if (!direction) continue;
      const amountIn = Number(new DataView(data.buffer, data.byteOffset).getBigUint64(9, true));
      const tokens = moved(tx, ix.accounts[direction.side === "yes" ? ACCOUNT.yes : ACCOUNT.no]);
      const collateral = moved(tx, ix.accounts[ACCOUNT.collateral]);
      const buy = direction.kind === "buy";
      const usdc = buy ? amountIn : collateral;
      const shares = buy ? tokens : amountIn;
      if (usdc <= 0 || shares <= 0) continue;
      const sidePrice = buy ? (usdc * (1 - FEE)) / shares : usdc / (1 - FEE) / shares;
      trades.push({
        signature: tx.transaction.signatures[0] ?? "",
        at: tx.blockTime,
        trader: keys[ix.accounts[ACCOUNT.signer] ?? -1] ?? "",
        ...direction,
        usdc,
        shares,
        yes: direction.side === "yes" ? sidePrice : 1 - sidePrice,
      });
    }
  }
  return trades.sort((a, b) => a.at - b.at);
}

export type MarketHistory = {
  /** USDC traded, in base units. */
  volume: number;
  traders: number;
  trades24h: number;
  /** The trades, newest first. */
  activity: Trade[];
  /** The Yes price over time: the seed at the market's start, every fill, then the price now. */
  line: { at: number; yes: number }[];
};

/** The statistics, activity and price line of a market from its trades. */
export function historyOf(
  trades: Trade[],
  market: { start: number; seed: number; now: { at: number; yes: number } },
): MarketHistory {
  return {
    volume: trades.reduce((sum, t) => sum + t.usdc, 0),
    traders: new Set(trades.map((t) => t.trader)).size,
    trades24h: trades.filter((t) => t.at > market.now.at - 86_400).length,
    activity: [...trades].reverse(),
    line: [
      { at: market.start, yes: market.seed },
      ...trades.map((t) => ({ at: t.at, yes: t.yes })),
      { at: market.now.at, yes: market.now.yes },
    ],
  };
}
