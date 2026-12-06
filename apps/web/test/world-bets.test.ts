import { describe, expect, it, vi } from "vitest";
import { placeDirectBet } from "../src/lib/pm/bets";
import type { Market } from "../src/lib/pm/market";
import { worldAddress } from "../src/lib/pm/outside";
import { placeBet } from "../src/lib/pm/placeBet";
import {
  heldWorldBets,
  loadWorldBets,
  PLAY_MONEY,
  placeWorldBet,
  playMoneyLeft,
} from "../src/lib/pm/worldBets";

const NOW = 1_796_600_000;
const memory = () => {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
  };
};
const market = (id = "g-0", closeIn = 5 * 3600): Market => ({
  market: worldAddress(id),
  creator: "world",
  mint: "",
  title: "Will the Lakers beat the Thunder?",
  start: NOW - 3600,
  end: NOW + closeIn,
  last: NOW,
  liquidity: 0,
  yes: 0,
  no: 0,
  winner: 0,
  outside: { venue: "world", simulated: true, kind: "nba", marketId: id, yesUsd: 500_000, noUsd: 520_000 },
});

describe("play money on a World preview market (ticket 171)", () => {
  it("starts every wallet with $100 and takes a bet's cost and fee from it", () => {
    const storage = memory();
    expect(playMoneyLeft("ana", {}, storage)).toBe(PLAY_MONEY);
    const placed = placeWorldBet({
      owner: "ana",
      market: market(),
      side: "yes",
      amount: 10_000_000n,
      now: NOW,
      storage,
    });
    expect(placed.ok).toBe(true);
    const left = playMoneyLeft("ana", {}, storage);
    expect(left).toBeLessThan(PLAY_MONEY - 9_500_000n);
    expect(left).toBeGreaterThanOrEqual(PLAY_MONEY - 10_000_000n);
    expect(playMoneyLeft("ben", {}, storage)).toBe(PLAY_MONEY);
  });

  it("refuses a bet for more than the play money left, and one under $5", () => {
    const storage = memory();
    const base = { owner: "ana", market: market(), side: "yes" as const, now: NOW, storage };
    expect(placeWorldBet({ ...base, amount: 101_000_000n })).toMatchObject({ ok: false });
    expect(placeWorldBet({ ...base, amount: 4_000_000n })).toMatchObject({ ok: false });
    expect(loadWorldBets("ana", storage)).toEqual([]);
  });

  it("refuses a market that has closed", () => {
    const storage = memory();
    const closed = market("g-0", -60);
    expect(
      placeWorldBet({ owner: "ana", market: closed, side: "no", amount: 5_000_000n, now: NOW, storage }),
    ).toMatchObject({
      ok: false,
    });
  });

  it("settles on the real market's result: a win pays one dollar a share, a loss pays nothing", () => {
    const storage = memory();
    const placed = placeWorldBet({
      owner: "ana",
      market: market("g-0"),
      side: "yes",
      amount: 10_000_000n,
      now: NOW,
      storage,
    });
    if (!placed.ok) throw new Error(placed.message);
    const shares = placed.bet.bet.contractsMicro;
    const after = NOW + 6 * 3600;
    expect(playMoneyLeft("ana", { "g-0": "yes" }, storage)).toBe(
      PLAY_MONEY - placed.bet.bet.costMicro - placed.bet.bet.feeMicro + shares,
    );
    expect(playMoneyLeft("ana", { "g-0": "no" }, storage)).toBe(
      PLAY_MONEY - placed.bet.bet.costMicro - placed.bet.bet.feeMicro,
    );
    const won = heldWorldBets("ana", { "g-0": "yes" }, after, storage)[0];
    const lost = heldWorldBets("ana", { "g-0": "no" }, after, storage)[0];
    const waiting = heldWorldBets("ana", {}, after, storage)[0];
    expect(won).toMatchObject({ side: "yes", winner: 1, won: true });
    expect(lost).toMatchObject({ side: "yes", winner: 2, won: false });
    expect(waiting).toMatchObject({ winner: 0 });
  });

  it("lists a wallet's simulated bets, newest first, marked simulated", () => {
    const storage = memory();
    const base = { owner: "ana", side: "yes" as const, amount: 5_000_000n, storage };
    placeWorldBet({ ...base, market: market("a-0"), now: NOW });
    placeWorldBet({ ...base, market: market("b-0"), now: NOW + 60 });
    const held = heldWorldBets("ana", {}, NOW + 120, storage);
    expect(held.map((h) => h.market)).toEqual(["world:b-0", "world:a-0"]);
    expect(held.every((h) => h.outside)).toBe(true);
  });
});

describe("a World preview market never produces a signed transaction (ticket 171)", () => {
  it("placing a bet on it signs nothing and sends nothing", async () => {
    const storage = memory();
    const wallet = { address: "ana", signTransaction: vi.fn(), name: "Demo" };
    const own = vi.fn();
    const result = await placeBet({
      market: market(),
      side: "yes",
      amount: 5_000_000n,
      now: NOW,
      wallet: wallet as never,
      own,
      storage,
    });
    expect(result).toEqual({ placed: true, signature: "play-money" });
    expect(wallet.signTransaction).not.toHaveBeenCalled();
    expect(own).not.toHaveBeenCalled();
    expect(loadWorldBets("ana", storage)).toHaveLength(1);
  });

  it("a market of Kasor's own still goes to the wallet's own bet", async () => {
    const own = vi.fn(async () => ({ placed: true as const, signature: "sig" }));
    const chain: Market = { ...market(), market: "RealMarket1111", outside: undefined };
    const result = await placeBet({
      market: chain,
      side: "yes",
      amount: 5_000_000n,
      now: NOW,
      wallet: { address: "ana" } as never,
      own,
      storage: memory(),
    });
    expect(result).toEqual({ placed: true, signature: "sig" });
    expect(own).toHaveBeenCalledOnce();
  });

  it("the real order path refuses a World address before it signs or sends", async () => {
    const sign = vi.fn();
    const send = vi.fn();
    const pick = {
      market: worldAddress("g-0"),
      side: "yes" as const,
      minimum: 1,
      title: "t",
      end: NOW + 100,
    };
    const outcome = await placeDirectBet("ana", pick, 5_000_000n, { sign, send });
    expect(outcome).toEqual({ placed: false, maybe: false });
    expect(sign).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
});
