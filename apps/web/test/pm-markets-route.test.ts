import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildTitle } from "../src/lib/pm/rules";

const now = Math.floor(Date.now() / 1000);
const title = buildTitle({ kind: "count", day: "2099-01-01", threshold: 3000 });
const row = (name: string) => ({ publicKey: name, account: { name } });
const EVENT = "Will One Piece's banned or restricted list change before Dec 31?";
const EVENT_ADDRESS = "yEE4cqmZckaJyR4bt3HcNgrwwNFSGGLvp2mxcQtgthV";

vi.mock("@/lib/pm/events.json", () => ({
  default: {
    yEE4cqmZckaJyR4bt3HcNgrwwNFSGGLvp2mxcQtgthV: {
      short: "One Piece banlist changes by Dec 31?",
      rule: "Yes if Bandai announces a change before 2026-12-31 00:00 UTC. Otherwise No.",
      source: "Bandai's official One Piece Card Game banned and restricted list",
      url: "https://en.onepiece-cardgame.com/rules/restriction/",
    },
  },
}));

vi.mock("@/lib/pm/settings", () => ({ builder: "creator", marketClient: async () => ({}) }));
vi.mock("@/lib/pm/client", () => ({
  nowSeconds: () => now,
  creatorMarkets: async () => [row(EVENT), row(title), row("Will it rain?")],
  readMarket: (_key: string, account: { name: string }) => ({
    market: account.name === EVENT ? EVENT_ADDRESS : account.name,
    creator: "creator",
    mint: "m",
    title: account.name,
    start: now - 100,
    end: account.name === EVENT ? now + 20 * 86400 : now + 50000,
    last: now - 100,
    liquidity: 5,
    yes: 5,
    no: 5,
    winner: 0,
  }),
}));

describe("GET /api/pm/markets", () => {
  beforeEach(() => vi.resetModules());
  it("offers only markets a template wrote or the events table lists, each with its rule", async () => {
    const { GET } = await import("../src/app/api/pm/markets/route");
    const { markets, closed } = (await (await GET()).json()) as {
      markets: { title: string; rule?: { text: string; verifyUrl: string } }[];
      closed: string[];
    };
    expect(markets.map((m) => m.title)).toEqual([title, EVENT]);
    expect(markets[0]?.rule?.text).toContain("more than 3,000 pack purchases");
    expect(markets[0]?.rule?.verifyUrl).toContain("solscan.io");
    expect(markets[1]?.rule?.verifyUrl).toBe("https://en.onepiece-cardgame.com/rules/restriction/");
    expect(closed).not.toContain("Will it rain?");
  });
});
