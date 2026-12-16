import type { OwnedRow, PerpRow } from "../../src/lib/yoursSections";

/** The numbers of round 9's variant a, for the rows' markup: a kept Card, a long and a short. */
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
