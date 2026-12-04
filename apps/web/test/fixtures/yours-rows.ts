import type { BetRow, OwnedRow, PerpRow } from "../../src/lib/yoursSections";

/** The numbers of round 9's variant a, for the rows' markup: a kept Card, a long, a short and a Yes bet. */
export const owned: OwnedRow = {
  kind: "owned",
  card: "OwnedCard1111111111111111111111111111111111",
  name: "Glimmer Otter PSA 10",
  value: 226_000_000n,
  grade: "PSA 10",
  windowEndsAt: new Date("2026-11-25T16:00:00Z"),
};
export const longRow: PerpRow = {
  kind: "perp",
  market: "BTC",
  card: "LongCard11111111111111111111111111111111111",
  name: "Moss Heron PSA 10",
  value: 226_000_000n,
  pnl: 8_400_000n,
  owed: 84_840_000n,
  side: "long",
  leverage: 5,
  deadline: 1_795_449_000n,
  spark: [0, 1, 2, 3],
};
export const shortRow: PerpRow = {
  kind: "perp",
  market: "ETH",
  card: "ShortCard1111111111111111111111111111111111",
  name: "Tide Beetle PSA 10",
  value: 150_000_000n,
  pnl: -3_100_000n,
  owed: 60_600_000n,
  side: "short",
  leverage: 5,
  deadline: 1_795_449_000n,
  spark: [3, 2, 1, 0],
};
/** A prediction-market position: shown once ticket 24 gives real bets; no running screen builds one today. */
export const betRow: BetRow = {
  kind: "bet", reading: false,
  card: "BetCard111111111111111111111111111111111111",
  name: "Cinder Fox PSA 10",
  value: 120_000_000n,
  pnl: 4_600_000n,
  owed: 40_400_000n,
  question: "BTC above $100k on Friday",
  outcome: { label: "Yes", tone: "profit" },
  deadline: 1_795_449_000n,
  spark: [0, 1, 1, 2],
};
