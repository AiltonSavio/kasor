import { describe, expect, it } from "vitest";
import {
  accentFor,
  CATEGORIES,
  candidates,
  categoryOf,
  commonRange,
  formatOdds,
  formatRange,
  offeredPacks,
  packBorrowUpTo,
  packPolicy,
  parseMachines,
} from "../src/lib/packs";
import machines from "./fixtures/machines-devnet-2026-11-22.json";

const packs = parseMachines(machines);
const names = Object.fromEntries(
  (machines.machines as { code: string; name: string }[]).map((m) => [m.code, m.name]),
);

describe("parseMachines (the real devnet list, 2026-11-22)", () => {
  it("reads price, buyback share, tiers with odds, value ranges and stock", () => {
    const p = packs.find((x) => x.code === "onepiece_50");
    expect(p).toMatchObject({ price: 50, buybackPct: 85, isPublic: true, name: "One Piece Fair Wind" });
    expect(commonRange(p as never)).toEqual({ from: 25, to: 50 });
    expect(p?.tiers.map((t) => t.key)).toEqual(["common", "uncommon", "rare", "epic"]);
  });
  it("skips entries without a code, a price or all four tiers", () => {
    expect(
      parseMachines({ machines: [{ price: 5 }, { code: "x" }, { code: "y", price: 1, odds: {} }] }),
    ).toEqual([]);
  });
});

describe("which packs are offered (the catalogue: every rippable machine, round 21)", () => {
  const list = candidates(packs, names);
  const codes = list.map((p) => p.code);

  it("every price, no ceiling: the $1000 and $2500 packs are candidates too", () => {
    expect(codes).toContain("eionepiece_2500");
    expect(codes).toContain("eibaseball_1000");
  });

  it("never a machine with an empty tier it can draw from, a test machine or compressed NFTs", () => {
    for (const code of [
      "pokemon_25",
      "pokemon_50",
      "test_3",
      "static_65",
      "sweet_99",
      "pokemon_cnft",
      "eipokemon_5000",
    ]) {
      expect(codes).not.toContain(code);
    }
  });

  it("never Collector Crypt's cents-priced test copy of a machine (devnet's pokemon_50_cents)", () => {
    const machine = (code: string, name: string) => ({
      code,
      name,
      price: 50,
      public: true,
      instantBuyback: 90,
      odds: { common: 0.7, uncommon: 0.2, rare: 0.08, epic: 0.02 },
      tierRanges: {
        common: { start: 30, end: 60 },
        uncommon: { start: 60, end: 100 },
        rare: { start: 100, end: 500 },
        epic: { start: 500, end: 5000 },
      },
      stock: { common: 225, uncommon: 1767, rare: 415, epic: 1137 },
    });
    const both = parseMachines({
      machines: [
        machine("pokemon_50", "Elite Pokémon Gacha Pack"),
        machine("pokemon_50_cents", "Elite Pokémon Gacha Pack Cents"),
      ],
    });
    expect(candidates(both).map((p) => p.code)).toEqual(["pokemon_50"]);
  });

  it("several packs at one price: Pokémon, One Piece and the sports at $50 all stay", () => {
    const at50 = list.filter((p) => p.price === 50).map((p) => p.code);
    expect(at50).toEqual(
      expect.arrayContaining(["onepiece_50", "eionepiece_50", "eibaseball_50", "eifootball_50"]),
    );
  });

  it("sorted by category order, then price; Collector Crypt's own machine first within a price", () => {
    const keys = list.map((p) => [p.category.order, p.price] as const);
    expect(keys).toEqual([...keys].sort((a, b) => a[0] - b[0] || a[1] - b[1]));
    const onePiece50 = list.filter((p) => p.category.id === "onepiece" && p.price === 50).map((p) => p.code);
    expect(onePiece50).toEqual(["onepiece_50", "eionepiece_50"]);
    expect(list[0]?.category.id).toBe("pokemon");
  });

  it("offers every candidate a probe confirmed, in the same order, and nothing unconfirmed", () => {
    const rippable = new Set(["eibaseball_50", "onepiece_50", "eipokemon_100", "eionepiece_2500"]);
    expect(offeredPacks(list, rippable).map((p) => p.code)).toEqual([
      "eipokemon_100",
      "onepiece_50",
      "eionepiece_2500",
      "eibaseball_50",
    ]);
    expect(offeredPacks(list, new Set())).toEqual([]);
  });
});

describe("the category table", () => {
  it("names each machine's category from its code, never from Collector Crypt's menu", () => {
    expect(categoryOf("eionepiece_25").id).toBe("onepiece");
    expect(categoryOf("onepiece_50").id).toBe("onepiece");
    expect(categoryOf("eipokemon_2500").label).toBe("Pokémon");
    expect(categoryOf("eibaseball_1000").id).toBe("baseball");
    expect(categoryOf("eiriftbound_50").id).toBe("riftbound");
  });

  it("one id per sport, each its own filter chip (Ailton, 2026-11-26)", () => {
    for (const id of ["baseball", "football", "basketball"]) {
      const c = CATEGORIES.find((x) => x.id === id);
      expect(c?.chip).toBe(id);
    }
  });

  it("has unique ids and a strict order", () => {
    expect(new Set(CATEGORIES.map((c) => c.id)).size).toBe(CATEGORIES.length);
    const orders = CATEGORIES.map((c) => c.order);
    expect(orders).toEqual([...orders].sort((a, b) => a - b));
    expect(new Set(orders).size).toBe(orders.length);
  });

  it("a machine of an unknown category is named from its own name and sorts last", () => {
    const c = categoryOf("eiwidgets_50", "EI Widgets $50");
    expect(c.label).toBe("EI Widgets");
    expect(c.order).toBeGreaterThan(Math.max(...CATEGORIES.map((x) => x.order)));
  });
});

describe("what a pack lets the Player borrow", () => {
  const limits = { maxDrawBps: 7500, maxLoan: 500_000_000n };
  const pack = (price: number, buybackPct: number, commonTo: number) => ({
    ...(packs.find((p) => p.code === "eionepiece_25") as (typeof packs)[number]),
    price,
    buybackPct,
    tiers: [{ key: "common" as const, odds: 0.75, from: 1, to: commonTo, stock: 1 }],
  });

  it("is 75% of a common pull's buyback, in whole cents", () => {
    expect(packBorrowUpTo(pack(25, 85, 30), limits)).toBe(19_120_000n);
  });

  it("is capped by the largest single Loan, never 75% where the cap binds", () => {
    expect(packBorrowUpTo(pack(2500, 100, 3000), limits)).toBe(500_000_000n);
  });
});

describe("formatting", () => {
  it("odds and ranges", () => {
    expect(formatOdds(0.01)).toBe("1%");
    expect(formatOdds(0.005)).toBe("0.5%");
    expect(formatRange(25, 50)).toBe("$25 to $50");
    expect(formatRange(12.5, 25)).toBe("$12.50 to $25");
  });
  it("one accent per price point", () => {
    expect(accentFor(25)).toBe("#5fae84");
    expect(accentFor(50)).toBe("#d9a441");
    expect(accentFor(100)).toBe("#5b8fe0");
    expect(accentFor(250)).toBe("#9a72d8");
    expect(accentFor(1000)).toBe("#21c46e");
    expect(accentFor(2500)).toBe("#e8c26a");
  });
});

describe("the rule for each network lives in one place", () => {
  it("devnet probes machines and offers partner machines; mainnet does neither", () => {
    expect(packPolicy("devnet")).toEqual({ probe: true, partnerMachines: true });
    expect(packPolicy("mainnet")).toEqual({ probe: false, partnerMachines: false });
  });
  it("without partner machines only Collector Crypt's own public machines are candidates", () => {
    const list = candidates(packs, names, false);
    expect(list.every((p) => p.isPublic)).toBe(true);
    expect(list.map((p) => p.code)).toContain("onepiece_50");
    expect(list.map((p) => p.code)).not.toContain("eibaseball_25");
  });
});

it("keeps the ordinary catalogue intact and flags unsupported Token Pack distributions", () => {
  const ordinary = machines.machines.find((m) => m.code === "onepiece_50");
  if (!ordinary) throw new Error("missing machine fixture");
  const list = parseMachines({
    machines: [
      ordinary,
      { ...ordinary, code: "double_50", contains: 2 },
      { ...ordinary, code: "extra_50", odds: { ...ordinary.odds, bonus: 0.01 } },
      { ...ordinary, code: "normal_50", odds: { ...ordinary.odds, bonus: 0 } },
    ],
  });
  expect(list.map((p) => p.code)).toEqual(["onepiece_50", "double_50", "extra_50", "normal_50"]);
  expect(list.filter((p) => p.unsupportedDistribution).map((p) => p.code)).toEqual(["double_50", "extra_50"]);
});
