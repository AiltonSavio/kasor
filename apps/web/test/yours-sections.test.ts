import { describe, expect, it } from "vitest";
import { buildSections, type YoursRow } from "../src/lib/yoursSections";

const owned = (card: string, value: bigint): YoursRow => ({ kind: "owned", card, name: card, value });
const perp = (card: string, value: bigint, pnl: bigint, owed: bigint): YoursRow => ({
  kind: "perp",
  market: "SOL",
  card,
  name: card,
  value,
  pnl,
  owed,
  side: "long",
  leverage: 5,
});
const bet = (card: string, value: bigint, pnl: bigint, owed: bigint): YoursRow => ({
  kind: "bet",
  reading: false,
  card,
  name: card,
  value,
  pnl,
  owed,
  question: "BTC above $100k on Friday",
  outcome: { label: "Yes", tone: "profit" },
});

describe("Your Cards in three sections", () => {
  const rows = [
    owned("a", 226_000_000n),
    perp("b", 226_000_000n, 8_400_000n, 84_840_000n),
    perp("c", 150_000_000n, -3_100_000n, 60_600_000n),
    bet("d", 120_000_000n, 4_600_000n, 40_400_000n),
  ];
  const view = buildSections(rows);

  it("orders them On a perp, On a prediction market, Owned, each with its count", () => {
    expect(view.sections.map((s) => [s.title, s.rows.length])).toEqual([
      ["On a perp", 2],
      ["On a prediction market", 1],
      ["Owned", 1],
    ]);
  });
  it("hides a section with nothing in it", () => {
    const only = buildSections([owned("a", 1n)]);
    expect(only.sections.map((s) => s.title)).toEqual(["Owned"]);
    expect(buildSections([]).sections).toEqual([]);
  });
  it("keeps the order of the rows inside a section", () => {
    expect(view.sections[0]?.rows.map((r) => r.card)).toEqual(["b", "c"]);
  });
  it("totals the Buyback value, what is owed and the summed profit and loss", () => {
    expect(view.totals).toEqual({ cards: 722_000_000n, owed: 185_840_000n, positions: 9_900_000n });
  });
  it("sums a net loss with its sign", () => {
    expect(
      buildSections([perp("x", 1n, -5_000_000n, 1n), perp("y", 1n, 2_000_000n, 1n)]).totals.positions,
    ).toBe(-3_000_000n);
  });
});

describe("a practice result is not a position (QA P10)", () => {
  const practiceBet = (card: string, pnl: bigint): YoursRow => ({
    ...(bet(card, 120_000_000n, pnl, 40_400_000n) as Extract<YoursRow, { kind: "bet" }>),
    practiceResult: true,
  });
  it("leaves a won or lost practice bet out of Positions, and counts a real one", () => {
    expect(buildSections([practiceBet("d", 5_140_000n)]).totals.positions).toBe(0n);
    expect(buildSections([bet("d", 120_000_000n, 5_140_000n, 40_400_000n)]).totals.positions).toBe(
      5_140_000n,
    );
  });
});
