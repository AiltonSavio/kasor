import type { Network } from "../config";
import type { LoanExit } from "../exit";
import type { OpenLoan } from "../loans";
import type { PositionRead } from "../pm/positionRead";
import type { BetRead } from "../predict/betRead";
import type { Candle } from "../priceHistory";
import type { CardInfo } from "../useYours";
import type { Clock, KeyValue, LoanPorts } from "./ports";

/** Let every promise that is already settled run its callbacks. */
async function settle(): Promise<void> {
  for (let i = 0; i < 50; i++) await Promise.resolve();
}

/** A clock that moves only when told; timers run in order as it passes them. */
export function manualClock(start: number): Clock & { advance(ms: number): Promise<void> } {
  let now = start;
  const timers: { at: number; run: () => void }[] = [];
  return {
    now: () => now,
    after(ms, run) {
      const timer = { at: now + ms, run };
      timers.push(timer);
      return () => {
        const i = timers.indexOf(timer);
        if (i >= 0) timers.splice(i, 1);
      };
    },
    async advance(ms) {
      const until = now + ms;
      await settle();
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const next = timers[0];
        if (!next || next.at > until) break;
        timers.shift();
        now = Math.max(now, next.at);
        next.run();
        await settle();
      }
      now = until;
      await settle();
    },
  };
}

/** localStorage in memory, telling subscribers of every write (as another tab's writes would). */
export function memoryStore(seed: Record<string, string> = {}): KeyValue & { entries: Map<string, string> } {
  const entries = new Map(Object.entries(seed));
  const listeners = new Set<(key: string | null) => void>();
  return {
    entries,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => void entries.set(key, value),
    removeItem: (key) => void entries.delete(key),
    subscribe(onChange) {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
  };
}

export type FixtureWorld = {
  loan?: OpenLoan | null;
  info?: CardInfo;
  claim?: bigint;
  usdc?: bigint;
  lastExit?: LoanExit;
  price?: bigint;
  candles?: Candle[];
  bet?: BetRead;
  pmRead?: PositionRead;
  /** Phoenix's trader state, as its API answers it. */
  phoenixTrader?: unknown;
};

const COUNTED = [
  "loan",
  "card",
  "claim",
  "usdc",
  "lastExit",
  "price",
  "candles",
  "phoenix",
  "bet",
  "pm",
] as const;
type Counted = (typeof COUNTED)[number];

/**
 * The open Loan model's ports over a world held in memory: what each read answers, how many times
 * each was asked, and a way to hold one read's answer back.
 */
export function fixturePorts(input: FixtureWorld & { clock: Clock; network?: Network; store?: KeyValue }) {
  const world: FixtureWorld = { ...input };
  const calls = Object.fromEntries(COUNTED.map((k) => [k, 0])) as Record<Counted, number>;
  const holds: Partial<Record<Counted, (value: unknown) => void>> = {};
  const held: Partial<Record<Counted, true>> = {};
  const ask = <T>(key: Counted, answer: () => T): Promise<T> => {
    calls[key]++;
    if (held[key]) {
      delete held[key];
      return new Promise<T>((resolve) => {
        holds[key] = resolve as (value: unknown) => void;
      });
    }
    try {
      return Promise.resolve(answer());
    } catch (e) {
      return Promise.reject(e);
    }
  };
  const known = <T>(value: T | undefined, what: string): T => {
    if (value === undefined) throw new Error(`the fixture has no ${what}`);
    return value;
  };
  const ports: LoanPorts = {
    network: input.network ?? "devnet",
    clock: input.clock,
    store: input.store ?? memoryStore(),
    chain: {
      loan: () => ask("loan", () => world.loan ?? null),
      card: () => ask("card", () => known(world.info, "Card")),
      claim: () => ask("claim", () => world.claim ?? 0n),
      usdc: () => ask("usdc", () => known(world.usdc, "USDC balance")),
      lastExit: () => ask("lastExit", () => world.lastExit),
    },
    reads: {
      price: () => ask("price", () => known(world.price, "price")),
      candles: () => ask("candles", () => world.candles ?? []),
      phoenix: {
        mark: () => ask("phoenix", () => known(world.price, "price")),
        trader: () => ask("phoenix", () => known(world.phoenixTrader, "Phoenix trader state")),
        fills: () => ask("phoenix", () => []),
      },
      usdc: () => ask("usdc", () => known(world.usdc, "USDC balance")),
      bet: () => ask("bet", () => known(world.bet, "bet")),
      pm: {
        read: () => ask("pm", () => known(world.pmRead, "market")),
        settle: (_ref, kept) => ask("pm", () => kept),
      },
    },
  };
  return {
    ...ports,
    calls,
    set: (next: FixtureWorld) => Object.assign(world, next),
    /** The next call of `key` waits until released. */
    hold(key: Counted) {
      held[key] = true;
      return { release: (value: unknown) => holds[key]?.(value) };
    },
  };
}
