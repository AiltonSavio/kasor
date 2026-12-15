import { describe, expect, it } from "vitest";
import { type Pack, packMix, type Tier } from "../src/lib/packs";
import { offeredQuestion, type StockValues } from "../src/server/packSplit/pricing";
import { createStockKeeper, REREAD_GAP_MS } from "../src/server/packSplit/stockKeeper";
import { readPackStock, type StockPage } from "../src/server/packSplit/stockRead";

const USDC = 1_000_000n;

/** Devnet's Pokémon Riverbank on 2026-12-04: its recorded stock, and the pack as listed hours later, 39 Commons sold. */
const RECORDED: StockValues = {
  date: "2026-12-04",
  tiers: [
    { n: 573, from: 12.5, meanCents: 1850 },
    { n: 1745, from: 25, meanCents: 3797 },
    { n: 1586, from: 50, meanCents: 5897 },
    { n: 811, from: 125, meanCents: 54456 },
  ],
};
const RIVERBANK = {
  code: "eipokemon_25",
  price: 25,
  ev: 29.285672381105684,
  tiers: [
    { key: "common", odds: 0.75, from: 12.5, to: 25, stock: 534 },
    { key: "uncommon", odds: 0.2, from: 25, to: 50, stock: 1714 },
    { key: "rare", odds: 0.04, from: 50, to: 125, stock: 1581 },
    { key: "epic", odds: 0.01, from: 125, to: 2501, stock: 811 },
  ] satisfies Tier[],
} as Pack;
const REREAD: StockValues = {
  date: "2026-12-05",
  tiers: RECORDED.tiers.map((t, i) => ({ ...t, n: RIVERBANK.tiers[i]?.stock ?? 0 })),
};
const POT = 25n * USDC;

function keeperWith(over: Partial<Parameters<typeof createStockKeeper>[0]> = {}) {
  const alerts: string[] = [];
  const reads: string[] = [];
  let now = 1_800_000_000_000;
  const keeper = createStockKeeper({
    checkedIn: (code) => (code === RIVERBANK.code ? RECORDED : undefined),
    packs: async () => [RIVERBANK],
    read: async (pack) => {
      reads.push(pack.code);
      return REREAD;
    },
    now: () => now,
    alert: (event, detail) => alerts.push(`${event} ${JSON.stringify(detail)}`),
    ...over,
  });
  return { keeper, alerts, reads, later: (ms: number) => (now += ms) };
}

describe("a pack whose recorded stock has gone stale (Pokémon Riverbank, the hosted run of 2026-12-04)", () => {
  it("offers no tier question on the recorded reading: a tier holds 5% fewer Cards than recorded", () => {
    expect(offeredQuestion("tier", RIVERBANK, POT, { stock: RECORDED })).toBeUndefined();
  });

  it("is read again by the server itself, and the tier question is offered from the new reading", async () => {
    const { keeper, reads, alerts } = keeperWith();
    expect(keeper.stock(RIVERBANK.code)).toBe(RECORDED);
    keeper.stale(RIVERBANK.code);
    await keeper.idle();
    expect(reads).toEqual([RIVERBANK.code]);
    expect(keeper.stock(RIVERBANK.code)).toEqual(REREAD);
    const offered = offeredQuestion("tier", RIVERBANK, POT, { stock: keeper.stock(RIVERBANK.code) });
    expect(offered?.odds).toEqual([75, 20, 4, 1]);
    expect(offered?.prices.reduce((a, b) => a + b, 0n)).toBe(POT);
    expect(alerts).toEqual([]);
  });

  it("is read once however often it is found stale, and not again for ten minutes", async () => {
    const { keeper, reads, later } = keeperWith();
    for (let i = 0; i < 5; i++) keeper.stale(RIVERBANK.code);
    await keeper.idle();
    keeper.stale(RIVERBANK.code);
    await keeper.idle();
    expect(reads).toEqual([RIVERBANK.code]);
    later(REREAD_GAP_MS + 1);
    keeper.stale(RIVERBANK.code);
    await keeper.idle();
    expect(reads).toEqual([RIVERBANK.code, RIVERBANK.code]);
  });

  it("reads one pack at a time, so Collector Crypt is asked once a second at most", async () => {
    let reading = 0;
    let most = 0;
    const other = { ...RIVERBANK, code: "eionepiece_25" } as Pack;
    const { keeper } = keeperWith({
      packs: async () => [RIVERBANK, other],
      read: async () => {
        most = Math.max(most, ++reading);
        await new Promise((r) => setTimeout(r, 5));
        reading--;
        return REREAD;
      },
    });
    keeper.stale(RIVERBANK.code);
    keeper.stale(other.code);
    await keeper.idle();
    expect(most).toBe(1);
    expect(keeper.stock(other.code)).toEqual(REREAD);
  });

  it("alerts, and keeps the tier question shut, when the listing disagrees with what the pack states or cannot be read", async () => {
    const disagrees = keeperWith({ read: async () => "common lists 530 Cards, the pack states 534" });
    disagrees.keeper.stale(RIVERBANK.code);
    await disagrees.keeper.idle();
    expect(disagrees.keeper.stock(RIVERBANK.code)).toBe(RECORDED);
    expect(disagrees.alerts).toEqual([
      'pack-stock-stale {"code":"eipokemon_25","why":"common lists 530 Cards, the pack states 534"}',
    ]);

    const down = keeperWith({
      read: async () => {
        throw new Error("answered 503");
      },
    });
    down.keeper.stale(RIVERBANK.code);
    await down.keeper.idle();
    down.later(REREAD_GAP_MS + 1);
    down.keeper.stale(RIVERBANK.code);
    await down.keeper.idle();
    expect(down.alerts).toEqual(['pack-stock-stale {"code":"eipokemon_25","why":"Error: answered 503"}']);
  });

  it("serves a new reading it could not keep, and says the keeping failed", async () => {
    const { keeper, alerts } = keeperWith({
      kept: {
        load: () => ({}),
        save: () => {
          throw new Error("disk full");
        },
      },
    });
    keeper.stale(RIVERBANK.code);
    await keeper.idle();
    expect(keeper.stock(RIVERBANK.code)).toEqual(REREAD);
    expect(alerts).toEqual(['pack-stock-not-kept {"code":"eipokemon_25","why":"Error: disk full"}']);
  });

  it("keeps a new reading across a restart, and drops a kept one older than the recorded reading", async () => {
    let file: Record<string, StockValues> = {};
    const kept = { load: () => file, save: (all: Record<string, StockValues>) => (file = all) };
    const first = keeperWith({ kept });
    first.keeper.stale(RIVERBANK.code);
    await first.keeper.idle();
    expect(file).toEqual({ [RIVERBANK.code]: REREAD });
    expect(keeperWith({ kept }).keeper.stock(RIVERBANK.code)).toEqual(REREAD);

    file = { [RIVERBANK.code]: { ...REREAD, date: "2026-12-01" } };
    expect(keeperWith({ kept }).keeper.stock(RIVERBANK.code)).toBe(RECORDED);
  });
});

describe("reading a pack's stock from Collector Crypt's listing", () => {
  const SMALL = {
    code: "small_25",
    price: 25,
    ev: 0.75 * 20 + 0.2 * 30 + 0.04 * 60 + 0.01 * 200,
    tiers: [
      { key: "common", odds: 0.75, from: 12.5, to: 25, stock: 3 },
      { key: "uncommon", odds: 0.2, from: 25, to: 50, stock: 1 },
      { key: "rare", odds: 0.04, from: 50, to: 125, stock: 1 },
      { key: "epic", odds: 0.01, from: 125, to: 2501, stock: 1 },
    ] satisfies Tier[],
  } as Pack;
  const listing: Record<string, number[]> = { common: [18, 20, 22], uncommon: [30], rare: [60], epic: [200] };
  const pageOf =
    (cards: Record<string, number[]>) =>
    async (_code: string, tier: string, cursor?: string): Promise<StockPage> => {
      const all = cards[tier] ?? [];
      const from = cursor ? Number(cursor) : 0;
      const nfts = all.slice(from, from + 2).map((v) => ({ insured_value: String(v), rarity: tier }));
      return from + 2 < all.length ? { nfts, next: String(from + 2) } : { nfts };
    };

  /** The tallies of Cards with no name, year or count: every fact files them under its catch-all key. */
  const blank = (n: number, cents: number) => ({
    population: { none: [n, cents] },
    types: { single: [n, cents] },
    region: { "johto-sinnoh": [n, cents] },
    family: { grass: [n, cents] },
    crew: { other: [n, cents] },
    role: { casters: [n, cents] },
    year: { none: [n, cents] },
  });

  it("accepts an empty listing without a count for a tier that cannot be pulled", async () => {
    const pack = {
      ...SMALL,
      ev: 23.6,
      tiers: SMALL.tiers.map((tier) => {
        if (tier.key === "epic") return { ...tier, odds: 0, stock: undefined };
        return tier.key === "common" ? { ...tier, odds: 0.76 } : tier;
      }),
    };
    const stock = await readPackStock(pack, pageOf({ ...listing, epic: [] }), "2026-12-12");
    if (typeof stock === "string") throw new Error(stock);
    expect(stock.tiers[3]?.n).toBe(0);
  });

  it("counts each tier's Cards over every page and averages their insured value", async () => {
    expect(await readPackStock(SMALL, pageOf(listing), "2026-12-05")).toEqual({
      date: "2026-12-05",
      tiers: [
        {
          n: 3,
          from: 12.5,
          meanCents: 2000,
          values: [1800, 2000, 2200],
          categories: {},
          tallies: blank(3, 6000),
        },
        {
          n: 1,
          from: 25,
          meanCents: 3000,
          values: [3000],
          categories: {},
          tallies: blank(1, 3000),
        },
        {
          n: 1,
          from: 50,
          meanCents: 6000,
          values: [6000],
          categories: {},
          tallies: blank(1, 6000),
        },
        {
          n: 1,
          from: 125,
          meanCents: 20000,
          values: [20000],
          categories: {},
          tallies: blank(1, 20000),
        },
      ],
    });
  });

  it("tallies each tier's Cards and value by graded population, from the cut at or below it, and by single or dual type", async () => {
    const row = (value: number, gradePopulation: number | null, description: string) => ({
      insured_value: String(value),
      rarity: "common",
      gradePopulation,
      description,
      attributes: [{ trait_type: "Category", value: "Pokemon" }],
    });
    const common = [
      row(18, 11_760, "2023 #25 Pikachu PSA 10 Crown Zenith"),
      row(20, 7_500, "1999 #4 Charizard-Holo PSA 9 Base Set"),
      row(22, 299, "2021 #94 Gengar V PSA 10 Fusion Strike"),
      row(24, null, "2022 #189 Professor's Research CGC 9.5 Astral Radiance"),
      row(13, 0, "2024 #1 Pikachu PSA 10 Promo"),
    ];
    const pack = {
      ...SMALL,
      ev: 0.75 * 19.4 + 0.2 * 30 + 0.04 * 60 + 0.01 * 200,
      tiers: SMALL.tiers.map((t) => (t.key === "common" ? { ...t, stock: 5 } : t)),
    } as Pack;
    const pages = async (_code: string, tier: string): Promise<StockPage> =>
      tier === "common"
        ? { nfts: common }
        : { nfts: (listing[tier] ?? []).map((v) => ({ insured_value: String(v), rarity: tier })) };

    const stock = await readPackStock(pack, pages, "2026-12-07");
    if (typeof stock === "string") throw new Error(stock);
    expect(stock.tiers[0]?.tallies?.population).toEqual({
      "10000": [1, 1800],
      "7500": [1, 2000],
      "250": [1, 2200],
      none: [1, 2400],
      "0": [1, 1300],
    });
    expect(stock.tiers[0]?.tallies?.types).toEqual({ single: [3, 5500], dual: [2, 4200] });
    expect(stock.tiers[0]?.tallies?.region).toEqual({
      kanto: [4, 7300],
      "johto-sinnoh": [1, 2400],
    });
    expect(stock.tiers[0]?.tallies?.year).toEqual({
      "2023": [1, 1800],
      "1999": [1, 2000],
      "2021": [1, 2200],
      "2022": [1, 2400],
      "2024": [1, 1300],
    });
  });

  it("gives the franchise share of a tier's whole stock, not of its first page", async () => {
    // A Rare tier of 250 Cards: the first page of 100 (highest insured value first) is all One Piece, the 150 after
    // it Pokémon. Every other tier is One Piece.
    const rare = [
      ...Array.from({ length: 100 }, () => ({ value: 100, category: "One Piece" })),
      ...Array.from({ length: 150 }, () => ({ value: 60, category: "Pokemon" })),
    ];
    const piece = (value: number) => ({ value, category: "One Piece" });
    const cards: Record<string, { value: number; category: string }[]> = {
      common: [piece(20)],
      uncommon: [piece(30)],
      rare,
      epic: [piece(200)],
    };
    const pack = {
      ...SMALL,
      code: "onepiece_250",
      category: { id: "onepiece", label: "One Piece", order: 20, chip: "onepiece", cc: ["One Piece"] },
      ev: 0.75 * 20 + 0.2 * 30 + 0.04 * 76 + 0.01 * 200,
      tiers: SMALL.tiers.map((t) => ({ ...t, stock: cards[t.key]?.length ?? 0 })),
    } as Pack;
    const pages = async (_code: string, tier: string, cursor?: string): Promise<StockPage> => {
      const all = cards[tier] ?? [];
      const from = cursor ? Number(cursor) : 0;
      const nfts = all.slice(from, from + 100).map((c) => ({
        insured_value: String(c.value),
        rarity: tier,
        attributes: [{ trait_type: "Category", value: c.category }],
      }));
      return from + 100 < all.length ? { nfts, next: String(from + 100) } : { nfts };
    };

    const stock = await readPackStock(pack, pages, "2026-12-06");
    if (typeof stock === "string") throw new Error(stock);
    expect(stock.tiers.map((t) => t.categories)).toEqual([
      { "One Piece": 1 },
      { "One Piece": 1 },
      { "One Piece": 100, Pokemon: 150 },
      { "One Piece": 1 },
    ]);
    // 0.75 + 0.2 + 0.04 x 100/250 + 0.01: a first-page sample would say every pull is One Piece.
    expect(packMix(pack, stock)).toEqual([
      { id: "onepiece", label: "One Piece", share: expect.closeTo(0.976, 9) },
      { id: "pokemon", label: "Pokémon", share: expect.closeTo(0.024, 9) },
    ]);
  });

  it("takes a listing a few Cards off the count the pack states (Collector Crypt's listing lags it), counting what it lists", async () => {
    const lagging = {
      ...SMALL,
      tiers: SMALL.tiers.map((t) => (t.key === "common" ? { ...t, stock: 60 } : t)),
    } as Pack;
    const commons = Array.from({ length: 58 }, () => 20);
    const stock = await readPackStock(lagging, pageOf({ ...listing, common: commons }), "2026-12-07");
    if (typeof stock === "string") throw new Error(stock);
    expect(stock.tiers[0]?.n).toBe(58);
  });

  it("says why instead when the listing disagrees with what the pack states", async () => {
    const sixty = {
      ...SMALL,
      tiers: SMALL.tiers.map((t) => (t.key === "common" ? { ...t, stock: 60 } : t)),
    } as Pack;
    expect(
      await readPackStock(sixty, pageOf({ ...listing, common: Array.from({ length: 56 }, () => 20) }), "d"),
    ).toBe("common lists 56 Cards, the pack states 60");
    expect(await readPackStock(SMALL, pageOf({ ...listing, common: [18, 20, 26] }), "d")).toBe(
      "1 common Cards are outside the tier's range",
    );
    expect(await readPackStock({ ...SMALL, ev: 40 } as Pack, pageOf(listing), "d")).toBe(
      "odds times averages give $25.40, the pack states $40.00",
    );
  });
});
