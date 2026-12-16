import { describe, expect, it } from "vitest";
import { watchMarkets, withLivePrices } from "../src/lib/predict/livePrices";
import type { PredictChoice } from "../src/lib/predict/markets";
import { acceptTerms, minPayoutFor, termsHold } from "../src/lib/predict/terms";

const terms = { priceUsd: 460_000n, contractsMicro: 10_580_000n, payoutUsd: 10_580_000n, feeUsd: 130_000n };

describe("the minimum payout a Player accepts with a quote", () => {
  it("is 97% of the payout shown, in whole cents, rounded down", () => {
    expect(minPayoutFor(10_580_000n)).toBe(10_260_000n);
    expect(minPayoutFor(31_000_000n)).toBe(30_070_000n);
    expect(acceptTerms(terms).minPayoutUsd).toBe(10_260_000n);
  });

  it("holds at the minimum, above it and at better terms; not a cent below it", () => {
    const accepted = acceptTerms(terms);
    expect(termsHold(accepted, terms)).toBe(true);
    expect(termsHold(accepted, { ...terms, payoutUsd: 10_260_000n })).toBe(true);
    expect(termsHold(accepted, { ...terms, payoutUsd: 12_000_000n })).toBe(true);
    expect(termsHold(accepted, { ...terms, payoutUsd: 10_250_000n })).toBe(false);
  });

  it("does not hold when the fee is more than a cent higher, was never shown, or nothing was accepted", () => {
    const accepted = acceptTerms(terms);
    expect(termsHold(accepted, { ...terms, feeUsd: 140_000n })).toBe(true);
    expect(termsHold(accepted, { ...terms, feeUsd: 150_000n })).toBe(false);
    expect(termsHold(accepted, { ...terms, feeUsd: null })).toBe(false);
    expect(termsHold(acceptTerms({ ...terms, feeUsd: null }), terms)).toBe(false);
    expect(termsHold(undefined, terms)).toBe(false);
  });
});

describe("the ticket prices a chosen event as its markets are now", () => {
  const choice: PredictChoice = {
    eventId: "e",
    title: "Bitcoin Up or Down",
    kind: "crypto",
    closeTime: 100n,
    options: [
      { marketId: "UP", label: "Up", yesPriceUsd: 550_000n, noPriceUsd: null, closeTime: 100n },
      { marketId: "DOWN", label: "Down", yesPriceUsd: 460_000n, noPriceUsd: null, closeTime: 100n },
    ],
    fill: "keeper",
    minOrder: 5_000_000n,
    maxOrder: null,
  };

  it("a market that was read takes its live price; one not read yet keeps the listed price", () => {
    const live = withLivePrices(choice, { DOWN: { yesPriceUsd: 580_000n, noPriceUsd: null } });
    expect(live.options.map((o) => o.yesPriceUsd)).toEqual([550_000n, 580_000n]);
  });

  it("a side that has left the band is no longer offered, as in the list", () => {
    const live = withLivePrices(choice, { UP: { yesPriceUsd: 985_000n, noPriceUsd: null } });
    expect(live.options[0].yesPriceUsd).toBeNull();
  });

  it("reads the markets one at a time, spaced past the keyless limit, until stopped", async () => {
    const read: string[] = [];
    const gaps: number[] = [];
    let stop = () => {};
    const seen: Record<string, bigint | null> = {};
    await new Promise<void>((done) => {
      stop = watchMarkets(
        ["UP", "DOWN"],
        (id, m) => {
          seen[id] = m.yesPriceUsd;
        },
        {
          getMarket: async (id) => {
            read.push(id);
            if (id === "DOWN" && read.length === 2) throw new Error("rate limited");
            return { open: true, closeTime: 100n, yesPriceUsd: 500_000n, noPriceUsd: null, result: null };
          },
          sleep: async (ms) => {
            gaps.push(ms);
            if (gaps.length === 4) {
              stop();
              done();
            }
          },
        },
      );
    });
    expect(read).toEqual(["UP", "DOWN", "UP", "DOWN"]);
    expect(gaps.every((ms) => ms >= 2_000)).toBe(true);
    expect(seen).toEqual({ UP: 500_000n, DOWN: 500_000n });
  });
});
