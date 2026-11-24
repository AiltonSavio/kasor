import { describe, expect, it } from "vitest";
import { selectChoices } from "../src/lib/predict/markets";
import { claimSimulated, placeSimulatedBet, SIM_FEE_BPS, simulatedState } from "../src/lib/predict/sim";
import placed from "./fixtures/predict-order-polymarket.json";
import { real } from "./helpers/predict-fixtures";

const T0 = 1_795_000_000n;
const market = {
  marketId: "POLY-1-0",
  closeTime: T0 + 10n * 3600n,
  yesPriceUsd: 880_000n,
  noPriceUsd: null,
  result: null,
  resolvedAt: null,
};
const bet = () => placeSimulatedBet({ market, side: "yes", amount: 5_000_000n, now: T0 });

describe("the bet placed against a real market's price", () => {
  it("is marked as not real and keeps the market, the side and the time", () => {
    const b = bet();
    expect(b.simulated).toBe(true);
    expect(b.marketId).toBe("POLY-1-0");
    expect(b.isYes).toBe(true);
    expect(b.placedAt).toBe(T0);
  });

  it("buys about what a real $5 order for that market bought, fee and all", () => {
    const b = bet();
    const real = BigInt(placed.order.contractsMicro);
    const diff = b.contractsMicro > real ? b.contractsMicro - real : real - b.contractsMicro;
    expect(diff * 100n).toBeLessThan(real); // within one percent of the live build
    expect(b.contractsMicro % 10_000n).toBe(0n); // fills round down to 0.01 of a contract
  });

  it("spends no more than the deposit: the cost plus the fee never exceeds the amount", () => {
    const b = bet();
    expect(b.costMicro + b.feeMicro).toBeLessThanOrEqual(5_000_000n);
    expect(b.costMicro).toBe((b.contractsMicro * 880_000n) / 1_000_000n);
    expect(b.feeMicro).toBeGreaterThan(0n);
    expect(Number(b.feeMicro) / Number(b.costMicro)).toBeLessThan((Number(SIM_FEE_BPS) + 50) / 10_000);
  });

  it("buys NO at the NO price and refuses a side the market does not price", () => {
    const both = { ...market, noPriceUsd: 130_000n };
    const b = placeSimulatedBet({ market: both, side: "no", amount: 5_000_000n, now: T0 });
    expect(b.isYes).toBe(false);
    expect(b.contractsMicro).toBeGreaterThan(5_000_000n);
    expect(() => placeSimulatedBet({ market, side: "no", amount: 5_000_000n, now: T0 })).toThrow(/price/i);
  });

  it("refuses less than $5", () => {
    expect(() => placeSimulatedBet({ market, side: "yes", amount: 4_999_999n, now: T0 })).toThrow(/below/i);
  });

  it("works on a choice built from real listings", () => {
    const now = BigInt(Math.floor(real.now));
    const [choice] = selectChoices(real.events, { now, deadline: now + 64n * 3600n });
    const o = choice.options[0];
    const b = placeSimulatedBet({
      market: {
        marketId: o.marketId,
        closeTime: o.closeTime,
        yesPriceUsd: o.yesPriceUsd,
        noPriceUsd: o.noPriceUsd,
        result: null,
        resolvedAt: null,
      },
      side: "yes",
      amount: 5_000_000n,
      now,
    });
    expect(b.contractsMicro).toBeGreaterThan(0n);
  });
});

describe("the simulated bet over time", () => {
  it("is unfilled until the keeper's delay has passed, then open", () => {
    const b = bet();
    expect(simulatedState(b, market, T0)).toEqual({ kind: "unfilled" });
    expect(simulatedState(b, market, T0 + 5n)).toEqual({ kind: "unfilled" });
    expect(simulatedState(b, market, b.fillsAt)).toEqual({ kind: "open", contractsMicro: b.contractsMicro });
  });

  it("a round fills at once", () => {
    const b = placeSimulatedBet({
      market: { ...market, marketId: "BISON-x-UP", yesPriceUsd: 500_000n },
      side: "yes",
      amount: 5_000_000n,
      now: T0,
      instant: true,
    });
    expect(b.fillsAt).toBe(T0);
    expect(simulatedState(b, market, T0).kind).toBe("open");
  });

  it("waits for the result after the market closes", () => {
    const b = bet();
    expect(simulatedState(b, market, market.closeTime - 1n).kind).toBe("open");
    expect(simulatedState(b, market, market.closeTime)).toEqual({
      kind: "awaiting-result",
      contractsMicro: b.contractsMicro,
    });
  });

  it("wins $1 a contract when the real result is the Player's side, claimable until claimed", () => {
    const b = bet();
    const resolved = { ...market, result: "yes" as const, resolvedAt: market.closeTime + 3600n };
    expect(simulatedState(b, resolved, resolved.resolvedAt)).toEqual({
      kind: "won",
      payoutMicro: b.contractsMicro,
      claim: "claim-needed",
    });
    const claimed = claimSimulated(b, resolved.resolvedAt + 60n);
    expect(simulatedState(claimed, resolved, resolved.resolvedAt + 60n)).toEqual({
      kind: "won",
      payoutMicro: b.contractsMicro,
      claim: "claimed",
    });
  });

  it("is claimed for the Player 24 hours after the result, as the keeper does", () => {
    const b = bet();
    const resolved = { ...market, result: "yes" as const, resolvedAt: market.closeTime + 3600n };
    expect(simulatedState(b, resolved, resolved.resolvedAt + 24n * 3600n - 1n)).toMatchObject({
      claim: "claim-needed",
    });
    expect(simulatedState(b, resolved, resolved.resolvedAt + 24n * 3600n)).toMatchObject({
      claim: "claimed",
    });
  });

  it("loses when the real result is the other side", () => {
    const b = bet();
    const resolved = { ...market, result: "no" as const, resolvedAt: market.closeTime + 600n };
    expect(simulatedState(b, resolved, resolved.resolvedAt)).toEqual({ kind: "lost" });
  });

  it("does not show a result before the time it was known", () => {
    const b = bet();
    const resolved = { ...market, result: "yes" as const, resolvedAt: market.closeTime + 3600n };
    expect(simulatedState(b, resolved, market.closeTime + 60n).kind).toBe("awaiting-result");
  });

  it("refuses to claim a bet that has not won", () => {
    const b = bet();
    expect(() =>
      claimSimulated(b, T0 + 1n, { ...market, result: "no", resolvedAt: market.closeTime }),
    ).toThrow(/not won/i);
  });
});
