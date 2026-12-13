import { describe, expect, it } from "vitest";
import type { OwnedRow } from "../src/lib/yoursSections";
import { shelvesOf } from "../src/lib/yoursShelves";
import { collectionTotals } from "../src/lib/yoursTotals";

const PUNCH = "PunchMint1111111111111111111111111111111111";
const NOW = 1_800_000_000n;

const kept = (card: string, value: bigint): OwnedRow => ({ kind: "owned", card, name: card, value });
const totalsOf = (
  rows: Parameters<typeof collectionTotals>[0]["rows"],
  origins = new Map<string, string>(),
) => collectionTotals({ rows, shelves: shelvesOf(rows, origins, NOW) });

describe("Carla's collection totals", () => {
  it("gives the collection's value and no owed or positions figure when she has no Loan and no position", () => {
    const totals = totalsOf(
      [kept("heron", 12_230_000n), kept("otter", 226_000_000n)],
      new Map([["heron", PUNCH]]),
    );
    expect(totals.value).toBe(238_230_000n);
    expect(totals.owed).toBeUndefined();
    expect(totals.positions).toBeUndefined();
  });

  it("gives one line per shelf, with the same Cards and value the shelf shows", () => {
    const totals = totalsOf(
      [
        kept("heron", 12_230_000n),
        kept("whale", 48_000_000n),
        kept("otter", 300_000_000n),
        { ...kept("fox", 5n), owed: 1n },
      ],
      new Map([
        ["heron", PUNCH],
        ["whale", PUNCH],
        ["fox", PUNCH],
      ]),
    );
    expect(totals.byToken).toEqual([
      { token: PUNCH, cards: 2, value: 60_230_000n },
      { token: null, cards: 1, value: 300_000_000n },
    ]);
  });

  it("keeps what Ben owes on a Loan that paid for a Pack, with no positions figure", () => {
    const totals = totalsOf([{ ...kept("fox", 50_000_000n), owed: 20_200_001n, deadline: 1n }]);
    expect(totals.owed).toBe(20_210_000n);
    expect(totals.positions).toBeUndefined();
  });

  it("keeps what Ben owes and his positions when a Loan funds a perp", () => {
    const totals = totalsOf([
      kept("heron", 12_230_000n),
      {
        kind: "perp",
        market: "SOL",
        card: "whale",
        name: "whale",
        value: 226_000_000n,
        pnl: -3_100_000n,
        owed: 84_840_000n,
        side: "long",
        leverage: 5,
      },
    ]);
    expect(totals.owed).toBe(84_840_000n);
    expect(totals.positions).toBe(-3_100_000n);
  });
});
