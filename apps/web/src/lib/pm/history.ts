import { getBase58Encoder } from "@solana/kit";
import type { PmSide } from "./market";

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

export type Trade = {
  signature: string;
  at: number;
  trader: string;
  side: PmSide;
  kind: "buy" | "sell";
  usdc: number;
  shares: number;
  yes: number;
};

const SWAP = [248, 198, 158, 145, 225, 117, 135, 200];
const DIRECTIONS: ({ side: PmSide; kind: "buy" | "sell" } | undefined)[] = [
  { side: "yes", kind: "buy" },
  { side: "no", kind: "buy" },
  { side: "yes", kind: "sell" },
  { side: "no", kind: "sell" },
  undefined,
  undefined,
];
const FEE = 0.02;
const ACCOUNT = { signer: 0, market: 1, collateral: 6, yes: 7, no: 8 } as const;

const base58 = getBase58Encoder();

function moved(tx: NonNullable<RpcTransaction>, index: number | undefined): number {
  const find = (list: TokenBalance[] | null | undefined) =>
    Number(list?.find((b) => b.accountIndex === index)?.uiTokenAmount.amount ?? 0);
  return find(tx.meta?.postTokenBalances) - find(tx.meta?.preTokenBalances);
}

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
  volume: number;
  traders: number;
  trades24h: number;
  activity: Trade[];
  line: { at: number; yes: number }[];
};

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
