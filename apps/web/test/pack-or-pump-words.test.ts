import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { coinResult, dollarsBack, packLine, pickerPacks } from "@/lib/packOrPump";
import { CATEGORIES, type Pack } from "@/lib/packs";

const pokemon = CATEGORIES.find((c) => c.id === "pokemon") ?? (CATEGORIES[0] as Pack["category"]);
const onePiece = CATEGORIES.find((c) => c.id !== pokemon.id) as Pack["category"];
const pack = (code: string, price: number, category = pokemon): Pack => ({
  code,
  name: code,
  category,
  price,
  buybackPct: 85,
  isPublic: true,
  tiers: [],
});

describe("Pack or Pump's words", () => {
  it("says dollars back on the pack's price, and $0 for nothing", () => {
    expect(dollarsBack(0.8516, 25)).toBe("$21.29");
    expect(dollarsBack(0, 25)).toBe("$0");
    expect(dollarsBack(41.2, 25)).toBe("$1,030.00");
  });

  it("says a coin's result as a change, and gone for a coin with no money left", () => {
    expect(coinResult({ ratio: 0.06, vanished: false })).toBe("−94%");
    expect(coinResult({ ratio: 2.01, vanished: false })).toBe("+101%");
    expect(coinResult({ ratio: 0, vanished: true })).toBe("−100% · gone");
  });

  it("compares the pack the Player came from with its franchise's packs nearest in price, cheapest first", () => {
    const all = [
      pack("p25", 25),
      pack("p50", 50),
      pack("p100", 100),
      pack("p250", 250),
      pack("o50", 50, onePiece),
    ];
    expect(pickerPacks(all, all[1] as Pack).map((p) => p.code)).toEqual(["p25", "p50", "p100"]);
    expect(pickerPacks(all, all[3] as Pack).map((p) => p.code)).toEqual(["p50", "p100", "p250"]);
    expect(pickerPacks(all, all[4] as Pack).map((p) => p.code)).toEqual(["o50"]);
  });

  it("puts a line on the pack's screen only when both sides can be told", () => {
    expect(packLine({ state: "unavailable", packs: {} }, pack("p25", 25))).toBeUndefined();
  });

  it("never calls a pack safer: both are bets, and the pack has a floor", () => {
    const shown = [
      "../src/components/PackOrPumpScreen.tsx",
      "../src/components/PackOrPumpLine.tsx",
      "../src/lib/packOrPump.ts",
    ];
    for (const file of shown)
      expect(readFileSync(new URL(file, import.meta.url), "utf8"), file).not.toMatch(/\bsafe(r|st|ty)?\b/i);
  });
});
