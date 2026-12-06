import { poolAt } from "./market";
import { SIMULATED_SENTENCE } from "./outside";
import { buildTitle, ruleFor } from "./rules";

export const PM_NOW = Date.UTC(2026, 10, 27, 12) / 1000;

const LIQUIDITY = 301_294.84713592025;

const rule = (title: string) => {
  const found = ruleFor(title, "mainnet");
  return found ? { rule: found } : {};
};

export const pmMarket = (id: string, title: string, closesIn: number) => ({
  market: id,
  title,
  start: PM_NOW - 11259,
  last: PM_NOW - 2283,
  end: PM_NOW + closesIn,
  liquidity: LIQUIDITY,
  yes: 27753913.333161183,
  no: 17506341.148593873,
  winner: 0,
  creator: "fixture",
  mint: "fixture",
  ...rule(title),
});

const atChance = (id: string, title: string, price: number, closesIn: number) => ({
  ...pmMarket(id, title, closesIn),
  ...poolAt(price, LIQUIDITY, closesIn, PM_NOW),
});

export const LIST_MARKETS = [
  atChance("fixture-sales", buildTitle({ kind: "volume", day: "2026-11-27", threshold: 12000 }), 0.5, 13020),
  atChance("fixture-300", buildTitle({ kind: "count", day: "2026-11-27", threshold: 300 }), 0.81, 13020),
  atChance("fixture-10000", buildTitle({ kind: "count", day: "2026-11-27", threshold: 10000 }), 0.12, 13020),
  atChance(
    "fixture-tomorrow",
    buildTitle({ kind: "volume", day: "2026-11-28", threshold: 15000 }),
    0.38,
    97200,
  ),
];

export const HOME_MARKETS = [
  atChance("fixture-later", buildTitle({ kind: "count", day: "2026-11-29", threshold: 600 }), 0.64, 183600),
  ...LIST_MARKETS,
  atChance("fixture-ended", buildTitle({ kind: "count", day: "2026-11-26", threshold: 280 }), 0.9, -3600),
  atChance(
    "fixture-sales-tomorrow",
    buildTitle({ kind: "volume", day: "2026-11-28", threshold: 9000 }),
    0.27,
    97200,
  ),
  atChance("fixture-500", buildTitle({ kind: "count", day: "2026-11-27", threshold: 500 }), 0.45, 13020),
];

const world = (
  id: string,
  title: string,
  kind: "nba" | "crypto",
  yesUsd: number,
  noUsd: number,
  closesIn: number,
) => ({
  ...pmMarket(`world:${id}`, title, closesIn),
  creator: "world",
  mint: "",
  liquidity: 0,
  yes: 0,
  no: 0,
  rule: {
    text: `Yes if the Spurs win the game. No if the Pelicans win it. ${SIMULATED_SENTENCE} Its prices and its result come from the same market on Polymarket, read through Jupiter.`,
    source: "Polymarket, read through Jupiter",
    verifyUrl: "https://polymarket.com",
  },
  outside: { venue: "world" as const, simulated: true as const, kind, marketId: id, yesUsd, noUsd },
});

export const WORLD_SPURS = world(
  "fixture-spurs-0",
  "Will the Spurs beat the Pelicans?",
  "nba",
  580_000,
  430_000,
  190_000,
);
export const WORLD_BITCOIN = world(
  "fixture-btc-0",
  "Will Bitcoin be up at 4:00 PM ET?",
  "crypto",
  510_000,
  500_000,
  2820,
);

/** Kasor's own markets with two World preview markets among them, as the Predictions list shows them on devnet. */
export const WORLD_LIST_MARKETS = [
  WORLD_SPURS,
  ...LIST_MARKETS.slice(1, 2),
  WORLD_BITCOIN,
  ...LIST_MARKETS.slice(0, 1),
  ...LIST_MARKETS.slice(2),
];
