import { describe, expect, it } from "vitest";
import type { OwnedRow, YoursRow } from "../src/lib/yoursSections";
import { collectionLayout, shelvesOf } from "../src/lib/yoursShelves";

const PUNCH = "PunchMint1111111111111111111111111111111111";
const BONK = "BonkMint11111111111111111111111111111111111";
const NOW = 1_800_000_000n;
const ends = (seconds: number) => new Date((Number(NOW) + seconds) * 1000);
const DAY = 86_400;

const kept = (card: string, value: bigint, endsIn?: number): OwnedRow => ({
  kind: "owned",
  card,
  name: card,
  value,
  ...(endsIn !== undefined ? { windowEndsAt: ends(endsIn) } : {}),
});

describe("Carla's Cards on a shelf per token", () => {
  it("puts each kept Card on the shelf of the token it was bought for, the shelf with her newest pull first, USDC last", () => {
    const shelves = shelvesOf(
      [
        kept("heron", 12_230_000n, 29 * DAY),
        kept("otter", 226_000_000n, 21 * DAY),
        kept("whale", 48_000_000n, 23 * DAY),
        kept("fox", 9n, 30 * DAY),
      ],
      new Map([
        ["heron", PUNCH],
        ["whale", PUNCH],
        ["otter", BONK],
      ]),
      NOW,
    );
    expect(shelves.map((s) => [s.token, s.value, s.cards.map((c) => c.card)])).toEqual([
      [PUNCH, 60_230_000n, ["heron", "whale"]],
      [BONK, 226_000_000n, ["otter"]],
      [null, 9n, ["fox"]],
    ]);
  });

  it("puts a Card in its last day to sell first on its shelf, then the newest pull first", () => {
    const shelves = shelvesOf(
      [
        kept("old", 1n, 2 * DAY),
        kept("new", 1n, 21 * DAY),
        kept("urgent", 1n, 5 * 3600),
        kept("closed", 1n, -10),
      ],
      new Map(),
      NOW,
    );
    expect(shelves[0]?.cards.map((c) => c.card)).toEqual(["urgent", "new", "old", "closed"]);
  });

  it("while it is not known which token each Card came from, keeps them on one shelf that names no token", () => {
    const shelves = shelvesOf([kept("heron", 1n), kept("otter", 2n)], undefined, NOW);
    expect(shelves.map((s) => [s.token, s.cards.length])).toEqual([[undefined, 2]]);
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
    expect(shelvesOf(rows, new Map(), NOW).flatMap((s) => s.cards.map((c) => c.card))).toEqual(["heron"]);
  });
});

describe("what Your Cards draws where", () => {
  it("draws a Run's Cards in the Run, not on a shelf, and every other Card once", () => {
    const rows: YoursRow[] = [
      { ...kept("otter", 1n), owed: 25_250_000n, deadline: 1n },
      kept("heron", 2n),
      kept("beetle", 3n),
    ];
    const { shelves, lent } = collectionLayout(rows, new Map(), [{ cards: ["otter", "heron"] }], NOW);
    expect(shelves.flatMap((s) => s.cards.map((c) => c.card))).toEqual(["beetle"]);
    expect(lent.map((r) => r.card)).toEqual(["otter", "heron"]);
  });
});
