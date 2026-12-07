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
import type { Position } from "../src/lib/pm/position";
import type { BetRead } from "../src/lib/predict/betRead";
import type { StoredBet } from "../src/lib/predict/store";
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

describe("the predict bet", () => {
  const bet = { kind: "stand-in" } as unknown as StoredBet;
  const read = (state: BetRead["state"], canClaim = false): BetRead => ({
    state,
    canClaim,
    announcedContractsMicro: null,
    figures: {
      entryPriceUsd: null,
      markPriceUsd: null,
      valueUsd: null,
      pnlUsd: null,
      paysIfRightUsd: 64_520_000n,
    },
  });

  it("reads as it is placed, then as often as its state asks, and stops when it is over", () => {
    const s = withPosition("predict", bet);
    expect(due(s)["venue:read"]).toBe(0);
    expect(open(s).venue).toEqual({ key: "predict", bet, read: undefined });
    const placing = absorb(s, look("read", 10, { stored: bet, read: read({ kind: "placing" }) })).snapshot;
    expect(due(placing)["venue:read"]).toBe(at(3_010));
    const answeredLate = absorb(s, {
      ...look("read", 10, { stored: bet, read: read({ kind: "placing" }) }),
      heard: at(900),
    });
    expect(due(answeredLate.snapshot)["venue:read"]).toBe(at(3_900));
    const opened = absorb(
      placing,
      look("read", 3_010, { stored: bet, read: read({ kind: "open" } as never) }),
    ).snapshot;
    expect(due(opened)["venue:read"]).toBe(at(33_010));
    const lost = absorb(
      opened,
      look("read", 33_010, { stored: bet, read: read({ kind: "lost" } as never) }),
    ).snapshot;
    expect(due(lost)["venue:read"]).toBeUndefined();
  });

  it("stops after a read that failed", () => {
    const s = absorb(withPosition("predict", bet), {
      of: "failed",
      at: at(5),
      reader: "venue:read",
    }).snapshot;
    expect(due(s)["venue:read"]).toBeUndefined();
  });

  it("offers the Player Claim with what it pays when the bet won", () => {
    const won = absorb(
      withPosition("predict", bet),
      look("read", 10, { stored: bet, read: read({ kind: "won" } as never, true) }),
    );
    expect(open(won.snapshot).exits.at(-1)).toEqual({
      exit: "claim-winnings",
      open: true,
      amount: 64_520_000n,
    });
  });
});

describe("the prediction-market Position", () => {
  const position = {
    owner: ANA,
    market: "M",
    side: "no",
    title: "Rain?",
    signature: "swap",
  } as unknown as Position;

  it("asks every 4 s whether a bet sent with the Borrow landed, and recalls the Position once it is answered", () => {
    const pending = { ...position, pending: { signature: "s", lastValidBlockHeight: "9" } } as Position;
    const s = withPosition("pm", pending);
    expect(open(s).venue).toMatchObject({ key: "pm", checking: true });
    const asked = absorb(s, look("settle", 10, pending)).snapshot;
    expect(due(asked)["venue:settle"]).toBe(at(4_010));
    const answered = absorb(asked, look("settle", 4_010, position)).snapshot;
    expect(due(answered).stored).toBe(0);
  });

  it("reads the market every 10 s; a lost bet offers no winnings", () => {
    const lost = absorb(
      withPosition("pm", position),
      look("read", 10, { title: "Rain?", amount: 9, winner: 1, end: 0, worth: 0 }),
    ).snapshot;
    expect(due(lost)["venue:read"]).toBe(at(10_010));
    expect(open(lost).exits.map((o) => o.exit)).toEqual(["repay", "giveup"]);
  });
});

describe("a Loan with no Position this browser remembers", () => {
  it("shows its Player the wallet's own positions, and a viewer nothing", () => {
    expect(open(withPosition("none", {})).venue).toEqual({ key: "none", walletPositionsOf: ANA });
    expect(open(withPosition("none", {}, "Other1111111111111111111111111111111111111")).venue).toEqual({
      key: "none",
      walletPositionsOf: undefined,
    });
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
