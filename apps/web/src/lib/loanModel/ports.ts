import type { Network } from "../config";
import type { LoanExit } from "../exit";
import type { LoanRef } from "../loanRef";
import type { OpenLoan } from "../loans";
import type { MarketKey } from "../markets";
import type { Position } from "../pm/position";
import type { PositionRead } from "../pm/positionRead";
import type { BetRead } from "../predict/betRead";
import type { StoredBet } from "../predict/store";
import type { Candle } from "../priceHistory";
import type { CardInfo } from "../useYours";

/** The chain as the open Loan screen reads it. */
export type LoanChain = {
  loan(card: string): Promise<OpenLoan | null>;
  card(card: string, viewer?: string): Promise<CardInfo>;
  claim(player: string): Promise<bigint>;
  usdc(holder: string): Promise<bigint>;
  lastExit(card: string, viewer?: string): Promise<LoanExit | undefined>;
};

/** Everything a Venue adapter reads outside the browser. */
export type VenueReads = {
  price(market: MarketKey): Promise<bigint>;
  candles(market: MarketKey, fromSeconds: number, toSeconds: number): Promise<Candle[]>;
  phoenix: {
    mark(market: MarketKey): Promise<bigint>;
    trader(owner: string): Promise<unknown>;
    fills(owner: string, market: MarketKey): Promise<unknown>;
  };
  usdc(holder: string): Promise<bigint>;
  bet(stored: StoredBet): Promise<BetRead>;
  pm: {
    read(position: Position): Promise<PositionRead>;
    /** Whether a bet sent with the Borrow landed; the answer is the Position to keep (or none). */
    settle(ref: LoanRef, kept: Position): Promise<Position | null>;
  };
};

/** localStorage's shape, with the other tabs' changes. */
export type KeyValue = Pick<Storage, "getItem" | "setItem" | "removeItem"> & {
  subscribe?(onChange: (key: string | null) => void): () => void;
};

export type Clock = { now(): number; after(ms: number, run: () => void): () => void };

/** Date and setTimeout, looked up on each call (so a test's fake timers apply). */
export const systemClock: Clock = {
  now: () => Date.now(),
  after: (ms, run) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
};

export type LoanPorts = {
  network: Network;
  clock: Clock;
  chain: LoanChain;
  reads: VenueReads;
  store: KeyValue;
};
