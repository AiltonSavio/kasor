import { describe, expect, it } from "vitest";
import type { OwnedRow, YoursRow } from "../src/lib/yoursSections";
import { collectionTotals } from "../src/lib/yoursTotals";

const PUNCH = "PunchMint1111111111111111111111111111111111";

const kept = (card: string, value: bigint): OwnedRow => ({ kind: "owned", card, name: card, value });

describe("Carla's collection totals", () => {
  it("gives the collection's value and no owed or positions figure when she has no Loan and no position", () => {
    const totals = collectionTotals({
      rows: [kept("heron", 12_230_000n), kept("otter", 226_000_000n)],
      origins: new Map([["heron", PUNCH]]),
      prices: {},
    });
    expect(totals.value).toBe(238_230_000n);
    expect(totals.owed).toBeUndefined();
    expect(totals.positions).toBeUndefined();
  });

  it("groups her Cards by the token they were bought for, largest value first, with plain USDC Cards last", () => {
    const BONK = "BonkMint11111111111111111111111111111111111";
    const totals = collectionTotals({
      rows: [
        kept("heron", 12_230_000n),
        kept("fox", 8_000_000n),
        kept("otter", 226_000_000n),
        kept("whale", 16_460_000n),
        kept("beetle", 300_000_000n),
      ],
      origins: new Map([
        ["heron", PUNCH],
        ["fox", PUNCH],
        ["whale", PUNCH],
        ["otter", BONK],
      ]),
      prices: { [PUNCH]: 0.003293 },
    });
    expect(totals.byToken.map(({ token, cards, value }) => ({ token, cards, value }))).toEqual([
      { token: BONK, cards: 1, value: 226_000_000n },
      { token: PUNCH, cards: 3, value: 36_690_000n },
      { token: null, cards: 1, value: 300_000_000n },
    ]);
  });

  it("says about how many tokens a group is worth where the token has a price, and nothing where it has none", () => {
    const totals = collectionTotals({
      rows: [kept("heron", 12_230_000n), kept("otter", 1_000_000n)],
      origins: new Map([
        ["heron", PUNCH],
        ["otter", "NoPriceMint1111111111111111111111111111111"],
      ]),
      prices: { [PUNCH]: 0.003293 },
    });
    const punch = totals.byToken.find((g) => g.token === PUNCH);
    expect(punch?.about).toBeCloseTo(3714, 0);
    expect(totals.byToken.find((g) => g.token !== PUNCH)?.about).toBeUndefined();
  });

  it("leaves a bet from a closed Loan out of the groups: it is not a Card she holds", () => {
    const totals = collectionTotals({
      rows: [
        kept("heron", 12_230_000n),
        {
          kind: "loose-bet",
          card: "gone",
          name: "gone",
          value: 0n,
          loanNumber: 1n,
          question: "q",
          outcome: { label: "Yes", tone: "profit" },
          pnl: 1n,
          reading: false,
          status: "Open",
          over: false,
        },
      ],
      origins: new Map([["gone", PUNCH]]),
      prices: {},
    });
    expect(totals.byToken).toEqual([{ token: null, cards: 1, value: 12_230_000n }]);
  });

  it("keeps what Ben owes on a Loan that paid for a Pack, with no positions figure", () => {
    const totals = collectionTotals({
      rows: [{ ...kept("fox", 50_000_000n), owed: 20_200_001n, deadline: 1n }],
      origins: new Map(),
      prices: {},
    });
    expect(totals.owed).toBe(20_210_000n);
    expect(totals.positions).toBeUndefined();
  });

  it("keeps what Ben owes and his positions when a Loan funds a perp", () => {
    const totals = collectionTotals({
      rows: [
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
      ],
      origins: new Map(),
      prices: {},
    });
    expect(totals.owed).toBe(84_840_000n);
    expect(totals.positions).toBe(-3_100_000n);
  });
});
