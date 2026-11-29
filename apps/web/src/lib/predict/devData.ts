import type { PredictChoice } from "./markets";

/** Fixed events for the dev pages: the shapes a Player meets, with prices and close times relative to `now`. Never used outside them. */
export function devChoices(now: bigint): PredictChoice[] {
  const at = (seconds: number) => now + BigInt(seconds);
  const game = (
    id: string,
    title: string,
    a: string,
    pa: number,
    b: string,
    pb: number,
    closeIn: number,
  ): PredictChoice => ({
    eventId: id,
    title,
    kind: "sports",
    closeTime: at(closeIn),
    options: [
      { marketId: `${id}-a`, label: a, yesPriceUsd: BigInt(pa), noPriceUsd: null, closeTime: at(closeIn) },
      { marketId: `${id}-b`, label: b, yesPriceUsd: BigInt(pb), noPriceUsd: null, closeTime: at(closeIn) },
    ],
    fill: "keeper",
    minOrder: 5_000_000n,
    maxOrder: null,
  });
  const strikes = (
    id: string,
    title: string,
    closeIn: number,
    rows: [string, number, number][],
  ): PredictChoice => ({
    eventId: id,
    title,
    kind: "crypto",
    closeTime: at(closeIn),
    options: rows.map(([label, yes, no]) => ({
      marketId: `${id}-${label}`,
      label,
      yesPriceUsd: BigInt(yes),
      noPriceUsd: BigInt(no),
      closeTime: at(closeIn),
    })),
    fill: "keeper",
    minOrder: 5_000_000n,
    maxOrder: null,
  });
  return [
    game(
      "g1",
      "Harbor Gulls vs Ridge Wolves",
      "Harbor Gulls",
      540_000,
      "Ridge Wolves",
      460_000,
      5 * 3600 + 120,
    ),
    strikes("c1", "Bitcoin above $100k on Friday?", 26 * 3600, [
      ["$94k", 880_000, 140_000],
      ["$98k", 740_000, 280_000],
      ["$100k", 620_000, 400_000],
      ["$104k", 310_000, 700_000],
    ]),
    strikes("c2", "Ethereum above $1,800 on Friday?", 26 * 3600, [
      ["$1,700", 810_000, 200_000],
      ["$1,800", 560_000, 450_000],
      ["$1,900", 240_000, 780_000],
    ]),
    game("g2", "Dune Hawks vs Fen Otters", "Dune Hawks", 380_000, "Fen Otters", 640_000, 14 * 3600),
    game("g3", "Salt City FC vs Marsh United", "Salt City FC", 450_000, "Marsh United", 570_000, 20 * 3600),
    strikes("c3", "Solana above $70 on Thursday?", 30 * 3600, [
      ["$66", 760_000, 250_000],
      ["$70", 510_000, 500_000],
    ]),
  ];
}

/** An Up-or-Down event for the dev pages: two outcomes named Up and Down, the shape of the five-minute and fifteen-minute rounds. */
export function devUpDown(now: bigint): PredictChoice {
  const closeTime = now + 9n * 60n;
  return {
    eventId: "u1",
    title: "Bitcoin Up or Down - November 29, 10:00AM-10:15AM ET",
    kind: "crypto",
    closeTime,
    options: [
      { marketId: "u1-up", label: "Up", yesPriceUsd: 360_000n, noPriceUsd: null, closeTime },
      { marketId: "u1-down", label: "Down", yesPriceUsd: 650_000n, noPriceUsd: null, closeTime },
    ],
    fill: "keeper",
    minOrder: 5_000_000n,
    maxOrder: null,
  };
}
