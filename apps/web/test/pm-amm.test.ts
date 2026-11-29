import { describe, expect, it } from "vitest";
import {
  DEV_LOAN,
  DEV_MARKET,
  eligibleMarket,
  fundingRoute,
  MAIN_USDC,
  marketQuote,
} from "../src/lib/pm/market";

const market = {
  start: 100,
  end: 43300,
  last: 100,
  liquidity: 10000000 * Math.sqrt((2 * Math.PI) / 43200),
  yes: 10000000,
  no: 10000000,
  winner: 0,
  title: "YES or NO",
  market: "market",
  mint: DEV_MARKET,
  creator: "builder",
};
describe("Kasor Prediction", () => {
  it("only spends the same USDC that the Loan supplied", () => {
    expect(() => fundingRoute("devnet", DEV_LOAN, DEV_MARKET)).toThrow(
      "This market takes a different currency from your Loan.",
    );
    expect(fundingRoute("devnet", DEV_LOAN, DEV_LOAN)).toBe("direct");
    expect(fundingRoute("mainnet", MAIN_USDC, MAIN_USDC)).toBe("direct");
    expect(() => fundingRoute("mainnet", DEV_LOAN, MAIN_USDC)).toThrow(
      "This market takes a different currency from your Loan.",
    );
  });
  it("quotes a funded builder market independently of a Loan or its deadline", () => {
    expect(eligibleMarket(market, "builder", 200)).toBe(true);
    expect(eligibleMarket(market, "another", 200)).toBe(false);
    expect(eligibleMarket({ ...market, end: 500 }, "builder", 200)).toBe(false);
    expect(eligibleMarket(market, "builder", 43300)).toBe(false);
    const quote = marketQuote(market, "yes", 1000000, 200);
    expect(quote.fee).toBe(20000);
    expect(quote.price).toBeCloseTo(0.5);
    expect(quote.payout).toBeGreaterThan(1000000);
    expect(quote.payout).toBeLessThan(1960000);
  });
});

it("keeps the latest Loan associated with a Card when an older prediction is claimed later", async () => {
  const { remember } = await import("../src/lib/pm/position");
  const { lastLoan } = await import("../src/lib/loanRef");
  const map = new Map<string, string>();
  const store = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, v: string) => map.set(key, v),
  };
  const { vi } = await import("vitest");
  vi.stubGlobal("localStorage", store);
  try {
    const card = "card",
      first = { card, loanNumber: 1n },
      second = { card, loanNumber: 2n };
    const position = {
      market: "market",
      title: "Question?",
      side: "yes" as const,
      minimum: 1,
      owner: "wallet",
    };
    remember(first, position);
    remember(second, position);
    remember(first, { ...position, claim: "receipt" });
    expect(lastLoan(card)?.loanNumber).toBe(2n);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("recovers both wallet sides after local history is cleared, including a resolved winning market", async () => {
  const { unlinkedHoldings } = await import("../src/lib/pm/holdings");
  const market = { market: "m", title: "Question?", yes: "Y", no: "N" };
  const balances = new Set(["Y", "N", "unrelated"]);
  expect(unlinkedHoldings([market], balances, []).map((p) => p.side)).toEqual(["yes", "no"]);
  expect(unlinkedHoldings([market], balances, [{ market: "m", side: "no" }]).map((p) => p.side)).toEqual([
    "yes",
  ]);
});

it("keeps swap and claim confirmations usable when history storage is unavailable", async () => {
  const { vi } = await import("vitest");
  const { remember } = await import("../src/lib/pm/position");
  vi.stubGlobal("localStorage", {
    setItem() {
      throw new Error("Storage unavailable");
    },
  });
  const ref = { card: "c", loanNumber: 1n };
  const position = { market: "m", title: "Question?", side: "yes" as const, owner: "w" };
  try {
    for (const receipt of [{}, { signature: "swap" }, { signature: "swap", claim: "claim" }]) {
      expect(() => remember(ref, { ...position, ...receipt })).not.toThrow();
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

it("uses the wallet balance for every Loan sharing a resolved market side", async () => {
  const { closedPositionSides } = await import("../src/lib/pm/holdings");
  const row = { market: "m", yes: "y", no: "n", winner: 1 };
  expect(closedPositionSides([row], new Set(["y", "n"]))).toEqual({ "m:no": "Lost" });
  expect(closedPositionSides([row], new Set(["n"]))).toEqual({
    "m:yes": "No winning tokens left",
    "m:no": "Lost",
  });
  expect(closedPositionSides([{ ...row, winner: 0 }], new Set())).toEqual({});
});
