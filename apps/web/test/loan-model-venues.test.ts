import { describe, expect, it } from "vitest";
import {
  absorb,
  derive,
  due,
  fold,
  initial,
  type Observation,
  type VenueKey,
  venueOf,
} from "../src/lib/loanModel";
import type { OpenLoan } from "../src/lib/loans";
import type { SimulatedTrade } from "../src/lib/trade";

const T = 1_800_000_000_000;
const SEC = BigInt(T / 1000);
const CARD = "So11111111111111111111111111111111111111112";
const ANA = "AnaWa11et1111111111111111111111111111111111";
const ref = { card: CARD, loanNumber: 7n };
const loan: OpenLoan = {
  address: "Loan1111111111111111111111111111111111111111" as never,
  state: "drawn",
  standard: "core",
  card: CARD as never,
  player: ANA as never,
  loanNumber: 7n,
  principal: 30_000_000n,
  fee: 300_000n,
  floor: 38_000_000n,
  windowEnd: SEC + 86_400n,
  deadline: SEC + 7_200n,
  depositedAt: SEC - 600n,
  drawnAt: SEC - 500n,
  recoveryAt: SEC + 82_800n,
};
const info = {
  standard: "core",
  borrowable: true,
  address: CARD,
  name: "Otter",
  imageUrl: undefined,
  owner: ANA,
} as const;
const at = (ms: number) => T + ms;

/** An open Loan whose Position this browser remembers at `key`. */
const withPosition = (key: VenueKey, stored: unknown, viewer: string | undefined = ANA) =>
  fold(initial({ card: CARD, viewer, network: "devnet", now: T }), [
    { of: "loan", at: at(0), value: loan },
    { of: "info", at: at(0), value: info },
    { of: "claim", at: at(0), value: 0n },
    { of: "stored", at: at(0), for: "loan:7", ref, venue: { key, stored } },
  ]);
const look = (name: string, ms: number, value: unknown): Observation => ({
  of: "venue",
  at: at(ms),
  look: name,
  value,
});
const open = (s: ReturnType<typeof withPosition>) => {
  const screen = derive(s);
  if (screen.kind !== "open") throw new Error(`not open: ${screen.kind}`);
  return screen;
};
const stored = (s: ReturnType<typeof withPosition>) => s.stored?.venue.stored;

describe("the practice trade", () => {
  const requested: SimulatedTrade = {
    simulated: true,
    card: CARD,
    loanNumber: 7n,
    market: "SOL",
    side: "short",
    leverage: 2,
    collateral: 30_000_000n,
    status: "requested",
    requestedAt: T - 1_000,
  };

  it("fills at the first price it reads, saves the fill and reads the price again at once", () => {
    const before = withPosition("practice", requested);
    expect(due(before)["venue:price"]).toBe(0);
    expect(due(before)["venue:candles"]).toBeUndefined();
    const { snapshot, writes } = absorb(before, look("price", 10, 150_000_000n));
    expect(stored(snapshot)).toMatchObject({ status: "open", entryPrice: 150_000_000n, filledAt: at(10) });
    expect(writes).toEqual([{ kind: "venue", key: "practice", stored: stored(snapshot) }]);
    expect(due(snapshot)["venue:price"]).toBe(0);
    expect(due(snapshot)["venue:candles"]).toBe(0);
  });

  it("a read that changes nothing, at the same instant as the fill, is not repeated", () => {
    const s = fold(withPosition("practice", requested), [
      look("price", 10, 150_000_000n),
      look("price", 10, 150_000_000n),
    ]);
    expect(due(s)["venue:price"]).toBe(at(10_010));
  });

  it("a read that failed after the fill waits 10 s, as any read does", () => {
    const s = fold(withPosition("practice", requested), [
      look("price", 10, 150_000_000n),
      { of: "failed", at: at(20), reader: "venue:price" },
    ]);
    expect(due(s)["venue:price"]).toBe(at(10_020));
  });

  it("then reads the price every 10 s and the candles every minute", () => {
    const s = fold(withPosition("practice", requested), [
      look("price", 10, 150_000_000n),
      look("price", 20, 150_000_000n),
      look("candles", 20, [{ time: Number(SEC) + 5, close: 149_000_000n }]),
      { of: "clock", at: at(30_000) },
    ]);
    expect(due(s)["venue:price"]).toBe(at(10_020));
    expect(due(s)["venue:candles"]).toBe(at(60_020));
    const venue = open(s).venue;
    expect(venue.key === "practice" && venue.points.map((p) => p.price)).toEqual([
      150_000_000n,
      149_000_000n,
      150_000_000n,
    ]);
  });

  it("closes at the last price when an Exit on this screen ends the Loan", () => {
    const s = fold(withPosition("practice", requested), [
      look("price", 10, 150_000_000n),
      look("price", 20, 140_000_000n),
    ]);
    const { snapshot, writes } = absorb(s, { of: "loanEnded", at: at(30) });
    expect(stored(snapshot)).toMatchObject({ status: "closed", exitPrice: 140_000_000n, closedAt: at(30) });
    expect(writes).toHaveLength(1);
    expect(due(snapshot)["venue:price"]).toBeUndefined();
  });

  it("closes at a fresh price when the Loan is found closed", () => {
    const filled = fold(withPosition("practice", requested), [
      look("price", 10, 150_000_000n),
      look("price", 20, 150_000_000n),
    ]);
    const s = fold(filled, [
      { of: "loan", at: at(10_000), value: null },
      { of: "info", at: at(10_001), value: info },
      {
        of: "stored",
        at: at(10_002),
        for: "closed",
        ref,
        venue: { key: "practice", stored: stored(filled) },
      },
    ]);
    expect(due(s)["venue:price"]).toBe(0);
    expect(stored(absorb(s, look("price", 10_003, 151_000_000n)).snapshot)).toMatchObject({
      status: "closed",
      exitPrice: 151_000_000n,
    });
  });
});

describe("the Phoenix trade", () => {
  const onPhoenix: SimulatedTrade = {
    simulated: false,
    phoenix: { owner: ANA, signature: "open-sig", collateralBefore: "0" },
    card: CARD,
    loanNumber: 7n,
    market: "SOL",
    side: "long",
    leverage: 3,
    collateral: 30_000_000n,
    status: "open",
    requestedAt: T - 1_000,
    entryPrice: 71_400_000n,
    filledAt: T - 1_000,
  };
  const empty = {
    snapshot: {
      capabilities: { flags: 62, state: "cold" },
      subaccounts: [{ subaccountIndex: 0, positions: [], margin: { positions: {} } }],
    },
  };
  const followed = (ms: number) => look("follow", ms, { price: 70_000_000n, trader: empty });

  it("reads the trader's state only, until two empty reads in a row; then the fills too", async () => {
    const asked: string[] = [];
    const reads = {
      phoenix: {
        mark: async () => {
          asked.push("mark");
          return 70_000_000n;
        },
        trader: async () => {
          asked.push("trader");
          return empty;
        },
        fills: async () => {
          asked.push("fills");
          return [];
        },
      },
    } as never;
    const env = { reads, store: localStorageStub(), network: "devnet" as const };
    const follow = venueOf("phoenix").looks.follow;
    const ctx = { now: T, ref, loan, viewer: ANA, isPlayer: true };
    await follow(onPhoenix, { candles: [], emptyReads: 1 }, env, ctx);
    expect(asked).toEqual(["mark", "trader"]);
    await follow(onPhoenix, { candles: [], emptyReads: 2 }, env, ctx);
    expect(asked.slice(2)).toEqual(["mark", "trader", "fills"]);
  });

  it("reads as closed on the third empty read, not before", () => {
    const twice = fold(withPosition("phoenix", onPhoenix), [followed(10), followed(10_010)]);
    expect(stored(twice)).toMatchObject({ status: "open" });
    const thrice = absorb(twice, followed(20_010));
    expect(stored(thrice.snapshot)).toMatchObject({ status: "closed", exitPrice: 70_000_000n });
    expect(thrice.writes).toHaveLength(1);
  });

  it("offers its owner Close trade; another viewer sees it closed", () => {
    expect(open(withPosition("phoenix", onPhoenix)).exits.at(-1)).toMatchObject({
      exit: "close-trade",
      open: true,
    });
    expect(
      open(withPosition("phoenix", onPhoenix, "Other1111111111111111111111111111111111111")).exits.at(-1),
    ).toMatchObject({
      exit: "close-trade",
      open: false,
      why: "not-player",
    });
  });

  it("reads its owner's wallet once its trade is closed", () => {
    const closed = withPosition("phoenix", { ...onPhoenix, status: "closed", exitPrice: 70_000_000n });
    expect(due(closed)["venue:balance"]).toBe(0);
    expect(due(fold(closed, [look("balance", 5, 1_000_000n)]))["venue:balance"]).toBeUndefined();
    expect(due(closed)["venue:follow"]).toBeUndefined();
  });
});

function localStorageStub() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}
