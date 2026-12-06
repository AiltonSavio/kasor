import { placeSimulatedBet, type SimBet } from "../predict/sim";
import { bigintReplacer, bigintReviver } from "../predict/store";
import type { Market, PmSide } from "./market";
import { type SubjectKind, worldMarketId } from "./outside";

/** What every wallet starts with on the World preview: play money, never USDC. */
export const PLAY_MONEY = 100_000_000n;
export const WORLD_MIN_BET = 5_000_000n;
const KEY = "kasor:world-sim:";

type Reading = Pick<Storage, "getItem">;
type Keeping = Reading & Pick<Storage, "setItem">;

/** A simulated bet on a World preview market, kept in this browser. It follows the real market's result. */
export type WorldBet = {
  owner: string;
  market: string;
  title: string;
  kind: SubjectKind;
  side: PmSide;
  bet: SimBet;
};

/** A market's result at its source, by the source's market id: Yes, No, or null while it is not decided. */
export type Results = Record<string, "yes" | "no" | null | undefined>;

export type HeldWorldBet = {
  outside: true;
  market: string;
  marketId: string;
  title: string;
  kind: SubjectKind;
  side: PmSide;
  /** 0 while the market is open or its result is awaited, 1 when Yes won, 2 when No won. */
  winner: number;
  won: boolean;
  end: number;
  shares: bigint;
  spent: bigint;
  entry: bigint;
  placedAt: bigint;
};

export function loadWorldBets(owner: string, storage: Reading = localStorage): WorldBet[] {
  try {
    const raw = storage.getItem(`${KEY}${owner}`);
    const bets = raw ? (JSON.parse(raw, bigintReviver) as WorldBet[]) : [];
    return Array.isArray(bets) ? bets : [];
  } catch {
    return [];
  }
}

function keep(owner: string, bets: WorldBet[], storage: Keeping): boolean {
  try {
    storage.setItem(`${KEY}${owner}`, JSON.stringify(bets, bigintReplacer));
    return true;
  } catch {
    return false;
  }
}

const spent = (b: WorldBet) => b.bet.costMicro + b.bet.feeMicro;
const wins = (b: WorldBet, results: Results) => {
  const result = results[b.bet.marketId];
  return result !== undefined && result !== null && (result === "yes") === b.bet.isYes;
};

/** The play money a wallet has left: $100, less what its bets cost, plus a dollar a share on every bet that won. */
export function playMoneyLeft(owner: string, results: Results, storage: Reading = localStorage): bigint {
  return loadWorldBets(owner, storage).reduce(
    (left, b) => left - spent(b) + (wins(b, results) ? b.bet.contractsMicro : 0n),
    PLAY_MONEY,
  );
}

export type WorldPlaced = { ok: true; bet: WorldBet } | { ok: false; message: string };

export function placeWorldBet(input: {
  owner: string;
  market: Market;
  side: PmSide;
  amount: bigint;
  now: number;
  results?: Results;
  storage?: Keeping;
}): WorldPlaced {
  const { owner, market, side, amount } = input;
  const storage = input.storage ?? localStorage;
  if (!market.outside) return { ok: false, message: "This is not a World preview market." };
  if (market.winner || input.now >= market.end) return { ok: false, message: "This market has closed." };
  if (amount < WORLD_MIN_BET) return { ok: false, message: "The smallest bet is $5." };
  let bet: SimBet;
  try {
    bet = placeSimulatedBet({
      market: {
        marketId: market.outside.marketId,
        closeTime: BigInt(market.end),
        yesPriceUsd: BigInt(market.outside.yesUsd),
        noPriceUsd: BigInt(market.outside.noUsd),
      },
      side,
      amount,
      now: BigInt(input.now),
      instant: true,
    });
  } catch {
    return { ok: false, message: "This market cannot take that bet right now." };
  }
  if (bet.contractsMicro <= 0n) return { ok: false, message: "That amount buys no shares." };
  if (bet.costMicro + bet.feeMicro > playMoneyLeft(owner, input.results ?? {}, storage))
    return { ok: false, message: "You do not have that much play money left." };
  const placed: WorldBet = {
    owner,
    market: market.market,
    title: market.title,
    kind: market.outside.kind,
    side,
    bet,
  };
  if (!keep(owner, [placed, ...loadWorldBets(owner, storage)], storage))
    return { ok: false, message: "This browser could not keep the bet." };
  return { ok: true, bet: placed };
}

/** A wallet's simulated bets, newest first, as positions: each carries its market's result once that is known. */
export function heldWorldBets(
  owner: string,
  results: Results,
  _now: number,
  storage: Reading = localStorage,
): HeldWorldBet[] {
  return loadWorldBets(owner, storage)
    .sort((a, b) => (a.bet.placedAt > b.bet.placedAt ? -1 : a.bet.placedAt < b.bet.placedAt ? 1 : 0))
    .map((b) => {
      const result = results[b.bet.marketId];
      return {
        outside: true as const,
        market: b.market,
        marketId: worldMarketId(b.market),
        title: b.title,
        kind: b.kind,
        side: b.side,
        winner: result === "yes" ? 1 : result === "no" ? 2 : 0,
        won: wins(b, results),
        end: Number(b.bet.closeTime),
        shares: b.bet.contractsMicro,
        spent: spent(b),
        entry: b.bet.priceUsd,
        placedAt: b.bet.placedAt,
      };
    });
}
