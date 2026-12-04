import { describe, expect, it } from "vitest";
import type { Tier } from "../src/lib/packs";
import { type CardFacts, cardFacts } from "../src/server/packSplit/answers";
import { offeredQuestion, type StockValues } from "../src/server/packSplit/pricing";
import fixture from "./fixtures/pack-split-pulls.json";

const USDC = 1_000_000n;

/** Devnet's eionepiece_25 as read on 2026-12-04: its whole stock, tier by tier, and the expected value it states. */
const ONE_PIECE_25 = {
  price: 25,
  ev: 25.059168971723285,
  tiers: [
    { key: "common", odds: 0.75, from: 12.5, to: 25, stock: 267 },
    { key: "uncommon", odds: 0.2, from: 25, to: 50, stock: 64 },
    { key: "rare", odds: 0.04, from: 50, to: 125, stock: 93 },
    { key: "epic", odds: 0.01, from: 125, to: 2501, stock: 793 },
  ] satisfies Tier[],
};
const STOCK: StockValues = {
  date: "2026-12-04",
  tiers: [
    { n: 267, from: 12.5, meanCents: 1855 },
    { n: 64, from: 25, meanCents: 3344 },
    { n: 93, from: 50, meanCents: 5182 },
    { n: 793, from: 125, meanCents: 23825 },
  ],
};
const POT = 25n * USDC;

describe("the tier question, priced from what the pack states", () => {
  it("gives each tier its stated chance times the average value of the Cards the pack holds in it", () => {
    const offered = offeredQuestion("tier", ONE_PIECE_25, POT, { stock: STOCK });
    expect(offered?.prices).toEqual([13_880_000n, 6_670_000n, 2_070_000n, 2_380_000n]);
    expect(offered?.odds).toEqual([75, 20, 4, 1]);
  });

  it("needs no pulls, and prices the same with them", () => {
    const pulls = { cards: fixture.pulls.map((p) => cardFacts(p.attributes)), snapshot: "snap-1" };
    expect(offeredQuestion("tier", ONE_PIECE_25, POT, { stock: STOCK, pulls })?.prices).toEqual(
      offeredQuestion("tier", ONE_PIECE_25, POT, { stock: STOCK })?.prices,
    );
  });

  it("is not offered once the pack's stated expected value has moved 2% from the stock it was read with", () => {
    expect(offeredQuestion("tier", { ...ONE_PIECE_25, ev: 25.4 }, POT, { stock: STOCK })).toBeDefined();
    expect(offeredQuestion("tier", { ...ONE_PIECE_25, ev: 25.7 }, POT, { stock: STOCK })).toBeUndefined();
    expect(offeredQuestion("tier", { ...ONE_PIECE_25, ev: 24.4 }, POT, { stock: STOCK })).toBeUndefined();
  });

  it("is not offered once a tier holds 5% more or fewer Cards than when its stock was read, whatever the total says", () => {
    const holding = (epic: number) => ({
      ...ONE_PIECE_25,
      tiers: ONE_PIECE_25.tiers.map((t) => (t.key === "epic" ? { ...t, stock: epic } : t)),
    });
    expect(offeredQuestion("tier", holding(760), POT, { stock: STOCK })).toBeDefined();
    expect(offeredQuestion("tier", holding(750), POT, { stock: STOCK })).toBeUndefined();
    expect(offeredQuestion("tier", holding(840), POT, { stock: STOCK })).toBeUndefined();
  });

  it("is not offered once a tier's range starts elsewhere than when its stock was read: the split is decided by those edges", () => {
    const tiers = ONE_PIECE_25.tiers.map((t) => (t.key === "rare" ? { ...t, from: 55 } : t));
    expect(offeredQuestion("tier", { ...ONE_PIECE_25, tiers }, POT, { stock: STOCK })).toBeUndefined();
  });

  it("is not offered for a pack that states no expected value, or whose stock was never read", () => {
    const { ev: _, ...silent } = ONE_PIECE_25;
    expect(offeredQuestion("tier", silent, POT, { stock: STOCK })).toBeUndefined();
    expect(offeredQuestion("tier", ONE_PIECE_25, POT, {})).toBeUndefined();
  });

  it("is not offered when a tier can never come out, since nobody would take it and the split would never fill", () => {
    const tiers = ONE_PIECE_25.tiers.map((t) => (t.key === "epic" ? { ...t, odds: 0 } : t));
    expect(offeredQuestion("tier", { ...ONE_PIECE_25, tiers }, POT, { stock: STOCK })).toBeUndefined();
    const empty = {
      ...STOCK,
      tiers: STOCK.tiers.map((t, i) => (i === 3 ? { n: 0, from: 125, meanCents: 0 } : t)),
    };
    expect(offeredQuestion("tier", ONE_PIECE_25, POT, { stock: empty })).toBeUndefined();
  });

  it("names the stock and the odds it priced from, so a split's record says which reading its prices came from", () => {
    const a = offeredQuestion("tier", ONE_PIECE_25, POT, { stock: STOCK });
    const later = offeredQuestion("tier", ONE_PIECE_25, POT, { stock: { ...STOCK, date: "2026-12-05" } });
    expect(a?.snapshot).toMatch(/^[0-9a-f]{32}$/);
    expect(later?.snapshot).not.toBe(a?.snapshot);
  });

  it("shows a chance under 1% as whole percents that still add up to 100", () => {
    const tiers = ONE_PIECE_25.tiers.map((t) =>
      t.key === "epic" ? { ...t, odds: 0.004 } : t.key === "common" ? { ...t, odds: 0.756 } : t,
    );
    const stock = { ...STOCK, tiers: STOCK.tiers.map((t, i) => (i === 3 ? { ...t, meanCents: 20000 } : t)) };
    const ev = 0.756 * 18.55 + 0.2 * 33.44 + 0.04 * 51.82 + 0.004 * 200;
    expect(offeredQuestion("tier", { ...ONE_PIECE_25, tiers, ev }, POT, { stock })?.odds).toEqual([
      76, 20, 4, 0,
    ]);
  });
});

describe("the questions a pack does not state", () => {
  const POKEMON_50 = {
    price: 50,
    tiers: [
      { key: "common", odds: 0.8, from: 30, to: 60, stock: 0 },
      { key: "uncommon", odds: 0.15, from: 60, to: 110, stock: 0 },
      { key: "rare", odds: 0.04, from: 110, to: 250, stock: 0 },
      { key: "epic", odds: 0.01, from: 250, to: 5001, stock: 0 },
    ] satisfies Tier[],
  };
  const cards: CardFacts[] = fixture.pulls.map((p) => cardFacts(p.attributes));

  it("are priced from the pack's pulls, with the pulls' snapshot", () => {
    const offered = offeredQuestion("gen1", POKEMON_50, 50n * USDC, { pulls: { cards, snapshot: "snap-1" } });
    expect(offered).toEqual({ prices: [36_230_000n, 13_770_000n], odds: [48, 52], snapshot: "snap-1" });
  });

  it("are not offered on a pack with no pulls, whatever its stock says", () => {
    expect(offeredQuestion("grade", ONE_PIECE_25, POT, { stock: STOCK })).toBeUndefined();
  });
});
