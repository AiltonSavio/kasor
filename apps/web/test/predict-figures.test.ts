import { describe, expect, it } from "vitest";
import { computeFigures } from "../src/lib/predict/figures";
import type { SimBet } from "../src/lib/predict/sim";
import type { Position } from "../src/lib/predict/state";

const bet: SimBet = {
  simulated: true,
  marketId: "m",
  isYes: true,
  placedAt: 0n,
  fillsAt: 0n,
  closeTime: 10n,
  priceUsd: 620_000n,
  contractsMicro: 64_520_000n,
  costMicro: 40_000_000n,
  feeMicro: 400_000n,
  claimedAt: null,
};
const sim = { kind: "stand-in" as const, bet };
const position = (over: Partial<Position> = {}): Position => ({
  openedAt: null,
  eventTitle: null,
  outcomeTitle: null,
  closeTime: null,
  avgPriceUsd: 620_000n,
  markPriceUsd: 690_000n,
  valueUsd: 44_518_800n,
  costUsd: 40_000_000n,
  pnlUsd: 4_100_000n,
  pubkey: "p",
  marketId: "m",
  isYes: true,
  contractsMicro: 64_520_000n,
  openOrders: 0,
  claimable: false,
  claimed: false,
  marketStatus: "open",
  result: null,
  ...over,
});

describe("the figures on the live Card", () => {
  it("in the sandbox: value is contracts at the live price, profit is value less what was spent", () => {
    const f = computeFigures({
      stored: sim,
      state: { kind: "open", contractsMicro: 64_520_000n },
      live: { yes: 690_000n, no: null },
    });
    expect(f.entryPriceUsd).toBe(620_000n);
    expect(f.markPriceUsd).toBe(690_000n);
    expect(f.valueUsd).toBe(44_518_800n);
    expect(f.pnlUsd).toBe(44_518_800n - 40_400_000n);
    expect(f.paysIfRightUsd).toBe(64_520_000n);
  });

  it("in the sandbox: nothing is known before the order fills, and a missing price leaves profit unknown", () => {
    expect(
      computeFigures({ stored: sim, state: { kind: "unfilled" }, live: { yes: 690_000n, no: null } }).pnlUsd,
    ).toBeNull();
    expect(
      computeFigures({ stored: sim, state: { kind: "open", contractsMicro: 1n }, live: undefined }).pnlUsd,
    ).toBeNull();
  });

  it("in the sandbox: a win is the payout less what was spent, a loss is minus what was spent, a cancel is zero", () => {
    expect(
      computeFigures({
        stored: sim,
        state: { kind: "won", payoutMicro: 64_520_000n, claim: "claim-needed" },
        live: undefined,
      }).pnlUsd,
    ).toBe(24_120_000n);
    expect(computeFigures({ stored: sim, state: { kind: "lost" }, live: undefined }).pnlUsd).toBe(
      -40_400_000n,
    );
    expect(computeFigures({ stored: sim, state: { kind: "cancelled" }, live: undefined }).pnlUsd).toBe(0n);
  });

  it("on the real route: the API's own entry, mark, value and profit while open", () => {
    const order = { kind: "order" as const, amount: 40_000_000n, contractsMicro: 64_520_000n };
    const f = computeFigures({
      stored: order,
      state: { kind: "open", contractsMicro: 64_520_000n },
      position: position(),
    });
    expect(f).toMatchObject({
      entryPriceUsd: 620_000n,
      markPriceUsd: 690_000n,
      valueUsd: 44_518_800n,
      pnlUsd: 4_100_000n,
      paysIfRightUsd: 64_520_000n,
    });
  });

  it("on the real route: a win and a loss are worked from the cost the API gives", () => {
    const order = { kind: "order" as const, amount: 40_000_000n, contractsMicro: 64_520_000n };
    expect(
      computeFigures({
        stored: order,
        state: { kind: "won", payoutMicro: 64_520_000n, claim: "claimed" },
        position: position({ marketStatus: "closed", result: "yes" }),
      }).pnlUsd,
    ).toBe(24_520_000n);
    expect(
      computeFigures({
        stored: order,
        state: { kind: "lost" },
        position: position({ marketStatus: "closed", result: "no" }),
      }).pnlUsd,
    ).toBe(-40_000_000n);
  });

  it("on the real route with no position yet, nothing is claimed about the figures", () => {
    const order = { kind: "order" as const, amount: 40_000_000n, contractsMicro: 64_520_000n };
    const f = computeFigures({ stored: order, state: { kind: "unfilled" }, position: undefined });
    expect(f.pnlUsd).toBeNull();
    expect(f.markPriceUsd).toBeNull();
    expect(f.paysIfRightUsd).toBe(64_520_000n);
  });
});
