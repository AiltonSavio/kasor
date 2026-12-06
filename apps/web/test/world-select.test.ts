import { describe, expect, it } from "vitest";
import { type Market, marketQuote } from "../src/lib/pm/market";
import { SIMULATED_SENTENCE } from "../src/lib/pm/outside";
import { selectWorld } from "../src/lib/pm/worldSelect";

const NOW = 1_796_600_000;
const HOUR = 3600;

const team = (id: string, title: string, yes: number, closeIn: number, status = "open") => ({
  provider: "polymarket",
  marketId: id,
  status,
  title,
  openTime: NOW - 86_400,
  closeTime: NOW + closeIn,
  sportsMarketType: "moneyline",
  pricing: { buyYesPriceUsd: yes, buyNoPriceUsd: 0 },
});
const game = (
  id: string,
  league: string,
  a: string,
  ya: number,
  b: string,
  yb: number,
  closeIn: number,
  extra: Record<string, unknown> = {},
) => ({
  eventId: id,
  category: "sports",
  tags: ["sports", league, "games"],
  metadata: { title: `${a} vs. ${b}`, slug: `${league}-${a}-${b}`.toLowerCase() },
  markets: [team(`${id}-0`, a, ya, closeIn), team(`${id}-1`, b, yb, closeIn)],
  ...extra,
});
const round = (id: string, asset: string, window: string, up: number, down: number, closeIn: number) => ({
  eventId: id,
  category: "crypto",
  tags: ["crypto"],
  metadata: {
    title: `${asset} Up or Down - December 6, ${window}`,
    slug: `${asset}-up-or-down`.toLowerCase(),
  },
  markets: ["Up", "Down"].map((label, i) => ({
    provider: "polymarket",
    marketId: `${id}-${i}`,
    status: "open",
    title: label,
    openTime: NOW - HOUR,
    closeTime: NOW + closeIn,
    sportsMarketType: null,
    pricing: { buyYesPriceUsd: i === 0 ? up : down, buyNoPriceUsd: 0 },
  })),
});

const FEED = [
  game("g-nba", "nba", "Lakers", 490_000, "Thunder", 520_000, 5 * HOUR),
  game("g-spurs", "nba", "Spurs", 580_000, "Pelicans", 430_000, 30 * HOUR),
  game("g-nba-far", "nba", "Suns", 400_000, "Rockets", 610_000, 90 * HOUR),
  game("g-started", "nba", "Heat", 400_000, "Pacers", 610_000, -2 * HOUR),
  game("g-nfl", "nfl", "Commanders", 180_000, "Titans", 830_000, 20 * HOUR),
  game("g-nhl", "nhl", "Sharks", 440_000, "Penguins", 570_000, 4 * HOUR),
  game("g-lopsided", "nfl", "Eagles", 990_000, "Cardinals", 30_000, 3 * HOUR),
  round("r-4h", "Bitcoin", "12:00PM-4:00PM ET", 110_000, 900_000, 4 * HOUR),
  round("r-15m", "Bitcoin", "1:45PM-2:00PM ET", 500_000, 510_000, 10 * 60),
  round("r-soon", "Bitcoin", "1:55PM-2:00PM ET", 500_000, 510_000, 3 * 60),
  round("r-eth", "Ethereum", "12:00PM-4:00PM ET", 250_000, 760_000, 4 * HOUR),
];

const picked = (feed: unknown[] = FEED): Market[] => selectWorld(feed, NOW);

describe("which markets World previews on devnet (ticket 171)", () => {
  it("takes single NBA and NFL games closing within two days, and one crypto round, soonest first", () => {
    expect(picked().map((m) => m.title)).toEqual([
      "Will Bitcoin be up at 4:00 PM ET?",
      "Will the Lakers beat the Thunder?",
      "Will the Commanders beat the Titans?",
      "Will the Spurs beat the Pelicans?",
    ]);
  });

  it("leaves out other sports, started games, games over two days away and prices a stranger could not trade", () => {
    const titles = picked().map((m) => m.title);
    for (const out of ["Sharks", "Heat", "Suns", "Eagles"]) expect(titles.join()).not.toContain(out);
  });

  it("takes only one crypto round: the one with the most time left within six hours, and never one about to close", () => {
    const rounds = picked().filter((m) => m.outside?.kind === "crypto");
    expect(rounds).toHaveLength(1);
    expect(rounds[0]?.outside?.marketId).toBe("r-4h-0");
    const shortOnes = FEED.filter((e) => ["r-15m", "r-soon"].includes((e as { eventId: string }).eventId));
    expect(picked(shortOnes).map((m) => m.outside?.marketId)).toEqual(["r-15m-0"]);
  });

  it("shows a market whose Yes and No come from the two teams' own prices", () => {
    const lakers = picked().find((m) => m.title.includes("Lakers"));
    expect(lakers?.outside).toMatchObject({
      venue: "world",
      simulated: true,
      kind: "nba",
      marketId: "g-nba-0",
      yesUsd: 490_000,
      noUsd: 520_000,
    });
    expect(lakers?.market).toBe("world:g-nba-0");
    expect(lakers?.end).toBe(NOW + 5 * HOUR);
    expect(lakers?.winner).toBe(0);
  });

  it("says in its Rules that it is simulated and where its prices and result come from", () => {
    const lakers = picked().find((m) => m.title.includes("Lakers"));
    expect(lakers?.rule?.text).toContain(SIMULATED_SENTENCE);
    expect(lakers?.rule?.text).toMatch(/same market on Polymarket, read through Jupiter/);
    expect(lakers?.rule?.source).toBe("Polymarket, read through Jupiter");
  });

  it("puts the Spurs first among the games of a day: the team of the packs' top player", () => {
    const feed = [
      game("a", "nba", "Bucks", 430_000, "Jazz", 580_000, 30 * HOUR),
      game("b", "nba", "Spurs", 580_000, "Pelicans", 430_000, 30 * HOUR),
    ];
    expect(picked(feed).map((m) => m.outside?.marketId)).toEqual(["b-0", "a-0"]);
  });

  it("can quote a bet on each market it lists", () => {
    for (const m of picked()) expect(marketQuote(m, "yes", 5_000_000, NOW).payout).toBeGreaterThan(5_000_000);
  });

  it("lists nothing from a feed it cannot read", () => {
    expect(picked([])).toEqual([]);
    expect(picked([null, 3, { eventId: 1 }])).toEqual([]);
  });
});
