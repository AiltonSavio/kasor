import { describe, expect, it } from "vitest";
import type { OwnedRow, YoursRow } from "../src/lib/yoursSections";
import { shelvesOf } from "../src/lib/yoursShelves";

const PUNCH = "PunchMint1111111111111111111111111111111111";
const BONK = "BonkMint11111111111111111111111111111111111";

const kept = (card: string, value: bigint, windowEndsAt?: string): OwnedRow => ({
  kind: "owned",
  card,
  name: card,
  value,
  ...(windowEndsAt ? { windowEndsAt: new Date(windowEndsAt) } : {}),
});

describe("Carla's Cards on a shelf per token", () => {
  it("puts each kept Card on the shelf of the token it was bought for, the shelf worth most first, USDC last", () => {
    const shelves = shelvesOf(
      [kept("heron", 12_230_000n), kept("otter", 226_000_000n), kept("whale", 48_000_000n), kept("fox", 9n)],
      new Map([
        ["heron", PUNCH],
        ["whale", PUNCH],
        ["otter", BONK],
      ]),
    );
    expect(shelves.map((s) => [s.token, s.value, s.cards.map((c) => c.card)])).toEqual([
      [BONK, 226_000_000n, ["otter"]],
      [PUNCH, 60_230_000n, ["heron", "whale"]],
      [null, 9n, ["fox"]],
    ]);
  });

  it("orders a shelf newest pull first: the latest end of the window to sell", () => {
    const shelves = shelvesOf(
      [
        kept("old", 1n, "2026-12-20T00:00:00Z"),
        kept("new", 1n, "2027-01-10T00:00:00Z"),
        kept("mid", 1n, "2026-12-30T00:00:00Z"),
      ],
      new Map(),
    );
    expect(shelves[0]?.cards.map((c) => c.card)).toEqual(["new", "mid", "old"]);
  });

  it("leaves Ben's Cards with a Loan, his trades and his bets off the shelves: they keep their own sections", () => {
    const rows: YoursRow[] = [
      kept("heron", 1n),
      { ...kept("fox", 2n), owed: 20_200_000n, deadline: 1n },
      {
        kind: "perp",
        market: "SOL",
        card: "whale",
        name: "whale",
        value: 3n,
        pnl: 0n,
        owed: 1n,
        side: "long",
        leverage: 2,
      },
    ];
    expect(shelvesOf(rows, new Map()).flatMap((s) => s.cards.map((c) => c.card))).toEqual(["heron"]);
  });
});
