import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { coinFigures, coinNote, coinResult, dollarsBack, packLine, pickerPacks } from "@/lib/packOrPump";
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

describe("Pack or Pump's words for one coin", () => {
  const punch = { mint: "NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump", symbol: "Punch", name: "パンチ" };
  const pool = { address: "A6KH", name: "Punch / SOL", dex: "pumpswap" };
  const measured = (hours: number, holds: number) =>
    ({
      state: "measured",
      coin: punch,
      pool,
      worst: 0.4544,
      typical: 0.9956,
      best: 30.28,
      holds,
      hours,
      fromSec: 0,
      toSec: 0,
    }) as const;

  it("names the 30 days, the holds and the source pool of a coin with a full month", () => {
    expect(coinNote(measured(720, 648))).toBe(
      "$Punch: $25 held three days, from every start hour of the last 30 days (648 holds). Punch / SOL pool on PumpSwap.",
    );
  });

  it("says how many days a younger coin covers", () => {
    expect(coinNote(measured(500, 428), 50)).toBe(
      "$Punch: $50 held three days, from every start hour of the 20 days of prices it has (428 holds). Punch / SOL pool on PumpSwap.",
    );
  });

  it("gives a coin too new to measure, an unknown address and a coin with no pool each their own sentence", () => {
    expect(coinNote({ state: "too-new", coin: punch, pool, hours: 52 })).toBe(
      "$Punch is too new to measure: its prices cover 2 days, and holding three days needs three days and a few hours of them.",
    );
    expect(coinNote({ state: "too-new", coin: punch, pool, hours: 10 })).toBe(
      "$Punch is too new to measure: its prices cover less than a day, and holding three days needs three days and a few hours of them.",
    );
    expect(coinNote({ state: "unknown" })).toBe("CoinGecko knows no Solana coin at that address.");
    expect(coinNote({ state: "no-pool", coin: punch })).toBe(
      "$Punch has no pool trading on Solana, so there are no prices to measure.",
    );
    expect(
      coinNote({ state: "failed", words: "CoinGecko can't be read right now. Try again in a minute." }),
    ).toBe("CoinGecko can't be read right now. Try again in a minute.");
  });

  it("shows a coin's figures only when it was measured, in dollars of the pack's price", () => {
    expect(coinFigures(measured(720, 648), 25)).toEqual({
      worst: "$11.36",
      typical: "$24.89",
      best: "$757.00",
    });
    expect(coinFigures({ state: "too-new", coin: punch, pool, hours: 52 }, 25)).toBeUndefined();
  });
});
