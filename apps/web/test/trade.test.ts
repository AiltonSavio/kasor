import { describe, expect, it } from "vitest";
import {
  closeTrade,
  fillTrade,
  markTrade,
  openSimulatedTrade,
  parseCoinbasePrice,
  parseStoredTrade,
  requestSimulatedTrade,
} from "../src/lib/trade";
import coinbase from "./fixtures/coinbase-sol.json";

describe("parseCoinbasePrice (real response)", () => {
  it("reads the spot price in USD micro-units", () => {
    expect(parseCoinbasePrice({ data: { amount: "70.16" } })).toBe(70_160_000n);
    expect(parseCoinbasePrice(coinbase)).toBeGreaterThan(0n);
  });
  it("refuses a body with no price", () => {
    expect(() => parseCoinbasePrice({})).toThrow();
  });
});

describe("a simulated 5x SOL long on $30 (the walk-through)", () => {
  const trade = openSimulatedTrade({
    card: "c",
    loanNumber: 7n,
    market: "SOL",
    side: "long",
    leverage: 5,
    collateral: 30_000_000n,
    entryPrice: 70_000_000n,
    now: 0,
  });
  it("gains $6.00 when SOL rises 4%: position $150, 4% of it", () => {
    const mark = markTrade(trade, 72_800_000n);
    expect(mark.pnl).toBe(6_000_000n);
    expect(mark.value).toBe(156_000_000n);
  });
  it("is liquidated one fifth below the entry price", () => {
    expect(markTrade(trade, 70_000_000n).liquidationPrice).toBe(56_000_000n);
  });
  it("a short gains when the price falls", () => {
    const short = { ...trade, side: "short" as const };
    expect(markTrade(short, 67_200_000n).pnl).toBe(6_000_000n);
    expect(markTrade(short, 70_000_000n).liquidationPrice).toBe(84_000_000n);
  });
});

describe("a simulated trade has three separate states", () => {
  const requested = requestSimulatedTrade({
    card: "c",
    loanNumber: 7n,
    market: "SOL",
    side: "long",
    leverage: 5,
    collateral: 11_000_000n,
    now: 1,
  });
  it("is requested first, with no price", () => {
    expect(requested.status).toBe("requested");
    expect(requested.entryPrice).toBeUndefined();
  });
  it("fills at an entry price, then closes at an exit price", () => {
    const open = fillTrade(requested, 70_000_000n, 2);
    expect(open).toMatchObject({ status: "open", entryPrice: 70_000_000n, filledAt: 2 });
    const closed = closeTrade(open, 71_400_000n, 3);
    expect(closed).toMatchObject({ status: "closed", exitPrice: 71_400_000n, closedAt: 3 });
    expect(markTrade(closed, closed.exitPrice ?? 0n).pnl).toBe(1_100_000n);
  });
  it("cannot close a trade that never filled", () => {
    expect(() => closeTrade(requested, 70_000_000n, 3)).toThrow();
  });
  it("reads a trade saved by the first build as an open trade", () => {
    const old = JSON.stringify({
      simulated: true,
      card: "c",
      side: "long",
      leverage: 5,
      collateral: "11000000",
      entryPrice: "70000000",
      openedAt: 7,
    });
    expect(parseStoredTrade(old)).toMatchObject({ status: "open", entryPrice: 70_000_000n, requestedAt: 7 });
  });
});
