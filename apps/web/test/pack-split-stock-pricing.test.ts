import { describe, expect, it } from "vitest";
import type { Tier } from "../src/lib/packs";
import { type CardFacts, cardFacts } from "../src/server/packSplit/answers";
import { cutsOn, offeredQuestion, questionText, type StockValues } from "../src/server/packSplit/pricing";
import { type StockQuestion, stockQuestion } from "../src/server/packSplit/questions";
import eipokemon50 from "./fixtures/pack-split-eipokemon-50-stock.json";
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

describe("the questions priced from what the pack holds", () => {
  /** Mainnet's eipokemon_50, read 2026-12-07: 6,381 Cards, each tier's Cards tallied by every fact. */
  const EIPOKEMON_50 = { ...eipokemon50.pack, tiers: eipokemon50.pack.tiers as Tier[], price: 50 };
  const STOCK_50 = eipokemon50.stock as unknown as StockValues;
  const POT_50 = 50n * USDC;
  const sum = (prices: readonly bigint[] = []) => prices.reduce((a, b) => a + b, 0n);

  it("cuts eipokemon_50's rarity at 300, 2,000 and 7,500 copies, as the research found, close to a quarter each", () => {
    const offered = offeredQuestion("rarity", EIPOKEMON_50, POT_50, { stock: STOCK_50 });
    expect(offered?.cuts).toEqual([300, 2_000, 7_500]);
    // The research's chances on 2026-12-06: 23.8, 26.8, 26.6 and 22.8%.
    [23.8, 26.8, 26.6, 22.8].forEach((chance, i) => {
      expect(Math.abs((offered?.odds[i] ?? 0) - chance)).toBeLessThanOrEqual(2);
    });
    expect(sum(offered?.prices)).toBe(POT_50);
  });

  it("names each seat with its copies, Rare holding the Cards with no count", () => {
    expect(questionText("rarity", 50, [300, 2_000, 7_500])).toEqual({
      title: "How rare is it?",
      answers: [
        "Common: 7,500+ copies",
        "Uncommon: 2,000 to 7,499 copies",
        "Scarce: 300 to 1,999 copies",
        "Rare: under 300 copies or no count",
      ],
    });
    expect(questionText("rarity", 50, [300]).answers).toEqual([
      "Common: 300+ copies",
      "Rare: under 300 copies or no count",
    ]);
    // A graded Card has at least one copy at its grade, so a first cut at 1 leaves Rare only the Cards with no count.
    expect(questionText("rarity", 100, [1, 200]).answers).toEqual([
      "Common: 200+ copies",
      "Scarce: 1 to 199 copies",
      "Rare: no count",
    ]);
  });

  it("falls back to three seats where no four are within 10 points of each other", () => {
    // A third of the pack has no count, so Rare alone holds 34%: four seats cannot come within 10 points.
    const lumpy: StockValues = {
      date: "2026-12-07",
      tiers: STOCK.tiers.map((t, i) => ({
        ...t,
        n: 100,
        tallies: {
          population:
            i === 0
              ? { none: [34, 34 * 1855], "100": [33, 33 * 1855], "1000": [33, 33 * 1855] }
              : { "100": [100, 100 * t.meanCents] },
        },
      })),
    };
    const pack = {
      ...ONE_PIECE_25,
      tiers: ONE_PIECE_25.tiers.map((t) => ({ ...t, stock: 100, odds: t.key === "common" ? 1 : 0 })),
      ev: 18.55,
    };
    const cuts = cutsOn(stockQuestion("rarity") as StockQuestion, pack, lumpy);
    expect(cuts).toHaveLength(2);
    expect(offeredQuestion("rarity", pack, POT, { stock: lumpy })?.odds).toEqual([33, 33, 34]);
  });

  it("keeps the first cuts when two choices are as even, however the chances are summed", () => {
    // Nine Cards of one chance each: 6, 30 and 400 leave 2, 2, 2 and 3 of them; 6, 30 and 750 leave 2, 2, 3 and 2.
    const card = (count: number): [number, number] => [count, count * 1000];
    const even: StockValues = {
      date: "2026-12-19",
      tiers: [
        {
          n: 9,
          from: 1,
          meanCents: 1000,
          tallies: { population: { "5": card(3), "250": card(3), "500": card(3) } },
        },
        {
          n: 6,
          from: 2,
          meanCents: 1000,
          tallies: {
            population: {
              "3": card(1),
              "20": card(1),
              "25": card(1),
              "300": card(1),
              "1500": card(1),
              "7500": card(1),
            },
          },
        },
      ],
    };
    const pack = {
      ev: 3,
      tiers: [
        { key: "common", odds: 0.1, from: 1, to: 2, stock: 9 },
        { key: "uncommon", odds: 0.2, from: 2, to: 3, stock: 6 },
      ] satisfies Tier[],
    };
    expect(cutsOn(stockQuestion("rarity") as StockQuestion, pack, even)).toEqual([6, 30, 400]);
  });

  it("is not offered on a reading taken before Cards were tallied, nor on a stale one", () => {
    const untallied = { ...STOCK_50, tiers: STOCK_50.tiers.map(({ tallies: _, ...t }) => t) };
    expect(offeredQuestion("rarity", EIPOKEMON_50, POT_50, { stock: untallied })).toBeUndefined();
    expect(
      offeredQuestion("rarity", { ...EIPOKEMON_50, ev: 60 }, POT_50, { stock: STOCK_50 }),
    ).toBeUndefined();
  });

  it("offers single or dual type on eipokemon_50 close to the research's 51.8 / 48.2, adding up to the pack price", () => {
    const offered = offeredQuestion("types", EIPOKEMON_50, POT_50, { stock: STOCK_50 });
    expect(Math.abs((offered?.odds[0] ?? 0) - 51.8)).toBeLessThanOrEqual(2);
    expect(sum(offered?.prices)).toBe(POT_50);
    expect(questionText("types", 50)).toEqual({
      title: "Single or dual type?",
      answers: ["Single type", "Dual type"],
    });
  });

  it("does not offer a question one of whose Answers can never come out, as dual type on a pack with no Pokémon", () => {
    const onePiece: StockValues = {
      ...STOCK,
      tiers: STOCK.tiers.map((t) => ({ ...t, tallies: { types: { single: [t.n, t.n * t.meanCents] } } })),
    };
    expect(offeredQuestion("types", ONE_PIECE_25, POT, { stock: onePiece })).toBeUndefined();
  });

  it("changes its snapshot with the cuts' reading, so a split's hash names the stock it was cut from", () => {
    const a = offeredQuestion("rarity", EIPOKEMON_50, POT_50, { stock: STOCK_50 });
    const b = offeredQuestion("rarity", EIPOKEMON_50, POT_50, { stock: { ...STOCK_50, date: "2026-12-08" } });
    expect(a?.snapshot).toMatch(/^[0-9a-f]{32}$/);
    expect(b?.snapshot).not.toBe(a?.snapshot);
  });

  it("still offers an uneven question: rarity on a pack where most Cards have no count, at the most even cuts", () => {
    const counted = (t: (typeof STOCK.tiers)[number]): StockValues["tiers"][number] => ({
      ...t,
      tallies: {
        population: { none: [t.n - 10, (t.n - 10) * t.meanCents], "100": [10, 10 * t.meanCents] },
      },
    });
    const offered = offeredQuestion("rarity", ONE_PIECE_25, POT, {
      stock: { ...STOCK, tiers: STOCK.tiers.map(counted) },
    });
    expect(offered?.cuts).toEqual([1]);
    expect(questionText("rarity", 25, offered?.cuts).answers).toEqual([
      "Common: 1+ copies",
      "Rare: no count",
    ]);
    expect(offered?.odds[1]).toBeGreaterThan(90);
    expect(sum(offered?.prices)).toBe(POT);
  });

  it("offers the region and the type family on eipokemon_50, each adding up to the pack price", () => {
    const region = offeredQuestion("region", EIPOKEMON_50, POT_50, { stock: STOCK_50 });
    // The research's three regions on eipokemon_50: 34.8, 33.1 and 32.1%.
    [34.8, 33.1, 32.1].forEach((chance, i) => {
      expect(Math.abs((region?.odds[i] ?? 0) - chance)).toBeLessThanOrEqual(3);
    });
    expect(sum(region?.prices)).toBe(POT_50);
    const family = offeredQuestion("family", EIPOKEMON_50, POT_50, { stock: STOCK_50 });
    // The research's four families: 22.4, 25.8, 28.2 and 23.5%.
    [22.4, 25.8, 28.2, 23.5].forEach((chance, i) => {
      expect(Math.abs((family?.odds[i] ?? 0) - chance)).toBeLessThanOrEqual(3);
    });
    expect(sum(family?.prices)).toBe(POT_50);
  });

  it("cuts a sports pack's years into eras, oldest first, the closest to even", () => {
    const years = (t: (typeof STOCK.tiers)[number]): StockValues["tiers"][number] => ({
      ...t,
      tallies: {
        year: {
          "2019": [Math.round(t.n * 0.25), 0],
          "2022": [Math.round(t.n * 0.25), 0],
          "2024": [Math.round(t.n * 0.25), 0],
          "2025": [t.n - 3 * Math.round(t.n * 0.25), 0],
        },
      },
    });
    const offered = offeredQuestion("era", ONE_PIECE_25, POT, {
      stock: { ...STOCK, tiers: STOCK.tiers.map(years) },
    });
    expect(offered?.cuts).toEqual([2022, 2024, 2025]);
    expect(questionText("era", 25, offered?.cuts)).toEqual({
      title: "Which era is it from?",
      answers: ["Up to 2021", "2022 to 2023", "2024", "2025 and later"],
    });
  });
});
