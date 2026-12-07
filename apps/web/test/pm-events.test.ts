import { describe, expect, it, vi } from "vitest";
import { DEV_MARKET, eligibleMarket } from "../src/lib/pm/market";

vi.mock("../src/lib/pm/events.json", () => ({
  default: {
    banlist: {
      short: "One Piece banlist changes by Dec 31?",
      rule: "Yes if Bandai's official One Piece Card Game banned and restricted list shows a change dated before 2026-12-31 00:00 UTC. Otherwise No.",
      source: "Bandai's official One Piece Card Game banned and restricted list",
      url: "https://en.onepiece-cardgame.com/rules/restriction/",
    },
  },
}));

const DAY = 86400;
const START = Date.UTC(2026, 11, 8) / 1000;
const market = (address: string, days: number) => ({
  market: address,
  title: "Will the One Piece banned or restricted list change by Dec 31?",
  creator: "builder",
  mint: DEV_MARKET,
  start: START,
  end: START + days * DAY,
  last: START,
  liquidity: 1_000_000,
  yes: 10_000_000,
  no: 10_000_000,
  winner: 0,
});

describe("event markets (dated official events, resolved by hand)", () => {
  it("lists a market in the events table for up to 31 days, and no other market over 48 hours", () => {
    const now = START + 3600;
    expect(eligibleMarket(market("banlist", 23), "builder", now)).toBe(true);
    expect(eligibleMarket(market("banlist", 31), "builder", now)).toBe(true);
    expect(eligibleMarket(market("banlist", 32), "builder", now)).toBe(false);
    expect(eligibleMarket(market("elsewhere", 3), "builder", now)).toBe(false);
    expect(eligibleMarket(market("elsewhere", 2), "builder", now)).toBe(true);
  });
});
