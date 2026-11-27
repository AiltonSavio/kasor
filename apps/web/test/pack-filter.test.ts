import { describe, expect, it } from "vitest";
import { CategoryGlyph, GLYPH_IDS } from "../src/components/CategoryGlyph";
import { chipFromQuery, chipsFor, filterPacks, indexAfterChip } from "../src/lib/packFilter";
import { CATEGORIES, candidates, MIXED, parseMachines } from "../src/lib/packs";
import machines from "./fixtures/machines-devnet-2026-11-22.json";

const packs = candidates(parseMachines(machines)).filter((p) =>
  [
    "eipokemon_100",
    "onepiece_50",
    "eionepiece_250",
    "eibaseball_50",
    "eifootball_100",
    "eibasketball_25",
  ].includes(p.code),
);

describe("the pack filter's chips", () => {
  it("All first, then one chip per category present, in the table's order", () => {
    expect(chipsFor(packs).map((c) => c.id)).toEqual([
      "all",
      "pokemon",
      "onepiece",
      "baseball",
      "football",
      "basketball",
    ]);
    expect(chipsFor(packs).map((c) => c.label)).toEqual([
      "All",
      "Pokémon",
      "One Piece",
      "Baseball",
      "Football",
      "Basketball",
    ]);
  });

  it("no category chip when nothing is offered, only All", () => {
    expect(chipsFor([]).map((c) => c.id)).toEqual(["all"]);
  });

  it("a chip keeps only its packs, in the row's order; All keeps every pack", () => {
    expect(filterPacks(packs, "onepiece").map((p) => p.code)).toEqual(["onepiece_50", "eionepiece_250"]);
    expect(filterPacks(packs, "all")).toEqual(packs);
  });
});

describe("the chip in the URL (?c=baseball)", () => {
  it("reads any category the table knows, even one not offered right now (its chip then shows the empty state)", () => {
    expect(chipFromQuery("baseball")).toBe("baseball");
    expect(chipFromQuery("lorcana")).toBe("lorcana");
    expect(chipFromQuery("mixed")).toBe("mixed");
  });
  it("falls back to All for nothing or garbage", () => {
    expect(chipFromQuery(null)).toBe("all");
    expect(chipFromQuery("")).toBe("all");
    expect(chipFromQuery("<script>")).toBe("all");
  });
  it("a chosen chip with no pack still shows, in the table's order, so it reads as selected", () => {
    expect(chipsFor(packs, "lorcana").map((c) => c.id)).toEqual([
      "all",
      "pokemon",
      "onepiece",
      "lorcana",
      "baseball",
      "football",
      "basketball",
    ]);
    expect(filterPacks(packs, "lorcana")).toEqual([]);
  });
});

describe("which pack is chosen after a chip changes", () => {
  it("stays on the same pack when the new chip holds it, else the chip's first", () => {
    const onePiece = filterPacks(packs, "onepiece");
    expect(indexAfterChip("eionepiece_250", onePiece)).toBe(1);
    expect(indexAfterChip("eibaseball_50", onePiece)).toBe(0);
    expect(indexAfterChip(undefined, onePiece)).toBe(0);
  });
});

describe("every category has its own glyph", () => {
  it("one per chip id in the table, and an unknown one still draws (a plain card)", () => {
    for (const c of [...CATEGORIES, MIXED]) expect(GLYPH_IDS).toContain(c.chip);
    expect(CategoryGlyph({ id: "widgets" })).toBeTruthy();
  });
});
