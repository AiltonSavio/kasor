import { describe, expect, it } from "vitest";
import {
  accentFor,
  candidateGroups,
  choosePacks,
  commonRange,
  epicOdds,
  formatOdds,
  formatRange,
  PACK_PRICE_CEILING,
  packName,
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
    expect(p).toMatchObject({ price: 50, buybackPct: 85, isPublic: true, name: "One Piece Pack" });
    expect(commonRange(p as never)).toEqual({ from: 25, to: 50 });
    expect(epicOdds(p as never)).toBe(0.01);
    expect(p?.tiers.map((t) => t.key)).toEqual(["common", "uncommon", "rare", "epic"]);
  });
  it("skips entries without a code, a price or all four tiers", () => {
    expect(
      parseMachines({ machines: [{ price: 5 }, { code: "x" }, { code: "y", price: 1, odds: {} }] }),
    ).toEqual([]);
  });
});

describe("packName", () => {
  it("names a pack by its category, from the code", () => {
    expect(packName("eionepiece_25", "eionepiece_25")).toBe("One Piece Pack");
    expect(packName("eibaseball_50", "EI Baseball $50")).toBe("Baseball Pack");
    expect(packName("pokemon_250", "Legendary Pokémon Gacha Pack")).toBe("Pokémon Pack");
  });
});

describe("which packs are offered", () => {
  const groups = candidateGroups(packs, PACK_PRICE_CEILING, names);

  it("only machines at or below the ceiling", () => {
    expect(Math.max(...groups.map((g) => g[0]?.price ?? 0))).toBeLessThanOrEqual(250);
    expect(candidateGroups(packs, 100, names).every((g) => (g[0]?.price ?? 0) <= 100)).toBe(true);
    expect(groups.flat().some((p) => p.code === "pokemon_1000")).toBe(false);
  });
  it("never a machine with an empty tier it can draw from, nor a test machine", () => {
    const codes = groups.flat().map((p) => p.code);
    expect(codes).not.toContain("pokemon_25");
    expect(codes).not.toContain("pokemon_50");
    expect(codes).not.toContain("test_3");
    expect(codes).not.toContain("static_65");
  });
  it("grouped by price, cheapest first", () => {
    const prices = groups.map((g) => g[0]?.price ?? 0);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
    expect(new Set(prices).size).toBe(prices.length);
  });
  it("puts Collector Crypt's own public machine first within a price", () => {
    expect(groups.find((g) => g[0]?.price === 50)?.[0]?.code).toBe("onepiece_50");
  });
  it("offers one pack per price, the first the probe confirmed, and skips a price where none is rippable", () => {
    const at250 = groups.find((g) => g[0]?.price === 250) ?? [];
    expect(at250[0]?.code).toBe("pokemon_250");
    const rippable = new Set(["onepiece_50", at250[1]?.code ?? "", "eibaseball_25"]);
    const chosen = choosePacks(groups, rippable);
    expect(chosen.map((p) => p.price)).toEqual([25, 50, 250]);
    expect(chosen.find((p) => p.price === 250)?.code).toBe(at250[1]?.code);
  });
  it("offers nothing when nothing was confirmed", () => {
    expect(choosePacks(groups, new Set())).toEqual([]);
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
    expect(accentFor(1000)).toBe("#e8c26a");
    expect(accentFor(77)).toMatch(/^#[0-9a-f]{6}$/);
    expect(accentFor(77)).toBe(accentFor(77));
  });
});

describe("the rule for each network lives in one place", () => {
  it("devnet probes machines and offers partner machines; mainnet does neither", () => {
    expect(packPolicy("devnet")).toEqual({ probe: true, partnerMachines: true });
    expect(packPolicy("mainnet")).toEqual({ probe: false, partnerMachines: false });
  });
  it("without partner machines only Collector Crypt's own public machines are candidates", () => {
    const groups = candidateGroups(packs, PACK_PRICE_CEILING, names, false);
    expect(groups.flat().every((p) => p.isPublic)).toBe(true);
    expect(groups.flat().map((p) => p.code)).toContain("onepiece_50");
    expect(groups.flat().map((p) => p.code)).not.toContain("eibaseball_25");
  });
});

describe("which category wins a price", () => {
  const tier = (key: "common" | "uncommon" | "rare" | "epic", odds: number) => ({
    key,
    odds,
    from: 1,
    to: 2,
    stock: 5,
  });
  const tiers = [tier("common", 0.75), tier("uncommon", 0.2), tier("rare", 0.04), tier("epic", 0.01)];
  const machine = (code: string, name: string, isPublic: boolean, buybackPct = 100) => ({
    code,
    name,
    price: 250,
    buybackPct,
    isPublic,
    tiers,
  });
  const baseball = machine("eibaseball_250", "Baseball Pack", false);
  const onePiece = machine("eionepiece_250", "One Piece Pack", false);
  const pokemon = machine("eipokemon_250", "Pokémon Pack", false);
  const publicPokemon = machine("pokemon_250", "Pokémon Pack", true, 90);

  it("prefers Pokémon, then One Piece, then the rest by name, when public machines are not rippable", () => {
    const [group] = candidateGroups([baseball, onePiece, pokemon, publicPokemon], 250, {});
    expect((group ?? []).map((p) => p.code)).toEqual([
      "pokemon_250",
      "eipokemon_250",
      "eionepiece_250",
      "eibaseball_250",
    ]);
    const chosen = choosePacks([group ?? []], new Set(["eibaseball_250", "eionepiece_250", "eipokemon_250"]));
    expect(chosen.map((p) => p.code)).toEqual(["eipokemon_250"]);
  });

  it("then One Piece when Pokémon cannot be ripped", () => {
    const [group] = candidateGroups([baseball, onePiece, pokemon], 250, {});
    expect(
      choosePacks([group ?? []], new Set(["eibaseball_250", "eionepiece_250"])).map((p) => p.code),
    ).toEqual(["eionepiece_250"]);
  });

  it("still offers Baseball when it is the only one that can be ripped", () => {
    const [group] = candidateGroups([baseball, onePiece, pokemon], 250, {});
    expect(choosePacks([group ?? []], new Set(["eibaseball_250"])).map((p) => p.code)).toEqual([
      "eibaseball_250",
    ]);
  });

  it("keeps public before partner, and a better buyback before the category", () => {
    const betterBaseball = machine("eibaseball2_250", "Baseball Pack", false, 100);
    const lowerPokemon = machine("eipokemon_250", "Pokémon Pack", false, 90);
    const [group] = candidateGroups([lowerPokemon, betterBaseball], 250, {});
    expect((group ?? [])[0]?.code).toBe("eibaseball2_250");
  });
});
