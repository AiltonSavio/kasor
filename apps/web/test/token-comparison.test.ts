import { expect, it } from "vitest";
import { comparePack } from "@/server/tokenPack/compare";

const pack = {
  price: 25,
  buybackPct: 80,
  ev: 29.6875,
  tiers: [
    { key: "common" as const, from: 10, to: 30, stock: 2, odds: 0.75 },
    { key: "rare" as const, from: 30, to: 70, stock: 1, odds: 0.25 },
  ],
};
const stock = {
  date: "2026-12-12",
  tiers: [
    { from: 10, n: 2, meanCents: 1875, values: [1250, 2500] },
    { from: 30, n: 1, meanCents: 6250, values: [6250] },
  ],
};
it("compares a $25 buy with equally likely Cards inside each published tier, after buyback", async () => {
  const result = await comparePack(pack, stock, async (amount) => amount / 1000n);
  expect(result).toEqual({
    direct: { usdc: "25000000", units: "25000" },
    low: { usdc: "10000000", units: "10000" },
    typical: { usdc: "20000000", units: "20000" },
    high: { usdc: "50000000", units: "50000" },
    chance: { better: 0.25, equal: 0, worse: 0.75 },
  });
});
it("handles nonlinear quotes and ties, and never treats an unpriced sale as zero", async () => {
  const result = await comparePack(pack, stock, async (n) => (n >= 20000000n ? 123456789123456789n : n));
  expect(result?.chance).toEqual({ better: 0, equal: 0.625, worse: 0.375 });
  const missing = await comparePack(pack, stock, async (n) => (n === 50000000n ? undefined : n));
  expect(missing?.high.units).toBeNull();
  expect(missing?.chance).toBeUndefined();
  expect(await comparePack(pack, { ...stock, tiers: stock.tiers.slice(1) }, async (n) => n)).toBeUndefined();
  expect(
    await comparePack(pack, { ...stock, tiers: stock.tiers.map((t) => ({ ...t, n: 9 })) }, async (n) => n),
  ).toBeUndefined();
});
it("bounds route reads and hides probabilities when intermediate amounts were not quoted", async () => {
  const amounts: bigint[] = [];
  const read = {
    date: stock.date,
    tiers: [
      { n: 15, from: 10, meanCents: 1700, values: Array.from({ length: 15 }, (_, i) => 1000 + i * 100) },
    ],
  };
  const result = await comparePack(
    { ...pack, ev: 17, tiers: [{ ...pack.tiers[0], stock: 15, odds: 1 }] },
    read,
    async (n) => {
      amounts.push(n);
      return n;
    },
  );
  expect(result?.typical.usdc).toBe("13600000");
  expect(amounts).toHaveLength(4);
  expect(result?.chance).toBeUndefined();
});

it("discards cached comparisons after one minute and when the Pack price changes", async () => {
  const { currentComparison } = await import("@/lib/data/tokenPacks");
  const stock = { at: 1000, prices: { direct: { usdc: "25000000", units: "400" } } };
  expect(currentComparison(stock, 25, 60999)).toBe(true);
  expect(currentComparison(stock, 25, 61000)).toBe(false);
  expect(currentComparison(stock, 50, 1001)).toBe(false);
});

it("withholds probabilities when the stock header and the individual Cards disagree", async () => {
  // Same count and ranges, but the two Common Cards now average $25 instead of $18.75.
  const mixed = { ...stock, tiers: [{ ...stock.tiers[0], values: [2400, 2600] }, stock.tiers[1]] };
  expect(await comparePack(pack, mixed, async (n) => n)).toBeUndefined();
});

it("rejects impossible tier weights even when they sum to one and match the stated EV", async () => {
  const invalid = {
    ...pack,
    ev: 7.8125,
    tiers: [
      { ...pack.tiers[0], odds: 1.25 },
      { ...pack.tiers[1], odds: -0.25 },
    ],
  };
  expect(await comparePack(invalid, stock, async (n) => n)).toBeUndefined();
});

it("honors a machine's fractional buyback and excludes stocked tiers it cannot pull", async () => {
  const machine = {
    ...pack,
    buybackPct: 87.5,
    ev: 18.75,
    tiers: [
      { ...pack.tiers[0], odds: 1 },
      { ...pack.tiers[1], odds: 0 },
    ],
  };
  const result = await comparePack(
    machine,
    stock,
    async () => {
      throw new Error("No swap quote for USDC");
    },
    { usdcOnly: true },
  );
  expect(result?.low).toEqual({ usdc: "10937500", units: "10937500" });
  expect(result?.typical).toEqual(result?.low);
  expect(result?.high).toEqual({ usdc: "21875000", units: "21875000" });
  expect(result?.chance).toEqual({ better: 0, equal: 0, worse: 1 });
});

it("does not quote outcomes above the Pack's active conversion limit even if a route responds", async () => {
  const requests: bigint[] = [];
  const prices = await comparePack(
    pack,
    stock,
    async (amount) => {
      requests.push(amount);
      return amount * 2n;
    },
    { aboveUsdc: "25000000" },
  );
  expect(prices?.high).toEqual({ usdc: "50000000", units: null });
  expect(prices?.direct.units).toEqual("50000000");
  expect(prices?.chance).toBeUndefined();
  expect(requests).not.toContain(50000000n);
});

it("drops a cached comparison if the current Pack limit excludes one of its token quotes", async () => {
  const { currentComparison } = await import("@/lib/data/tokenPacks");
  const prices = {
    direct: { usdc: "25000000", units: "400" },
    high: { usdc: "50000000", units: "790" },
  };
  expect(currentComparison({ at: 1000, prices }, 25, 1100, "50000000")).toBe(true);
  expect(currentComparison({ at: 1000, prices }, 25, 1100, "25000000")).toBe(false);
});

it("withholds the odds of beating a direct buy when one eligible Card is missing from the listing", async () => {
  const terms = { ...pack, ev: 15, tiers: [{ ...pack.tiers[0], stock: 21, odds: 1 }] };
  const partial = {
    date: stock.date,
    tiers: [{ from: 10, meanCents: 1500, n: 20, values: Array(20).fill(1500) }],
  };
  const result = await comparePack(terms, partial, async (n) => n);
  expect(result?.chance).toBeUndefined();
});
