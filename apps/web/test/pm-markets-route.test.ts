import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildTitle } from "../src/lib/pm/rules";

const now = Math.floor(Date.now() / 1000);
const title = buildTitle({ kind: "count", day: "2099-01-01", threshold: 3000 });
const row = (name: string) => ({ publicKey: name, account: { name } });

vi.mock("@/lib/pm/settings", () => ({ builder: "creator", marketClient: async () => ({}) }));
vi.mock("@/lib/pm/client", () => ({
  nowSeconds: () => now,
  creatorMarkets: async () => [row(title), row("Will it rain?")],
  readMarket: (_key: string, account: { name: string }) => ({
    market: account.name,
    creator: "creator",
    mint: "m",
    title: account.name,
    start: now - 100,
    end: now + 50000,
    last: now - 100,
    liquidity: 5,
    yes: 5,
    no: 5,
    winner: 0,
  }),
}));

describe("GET /api/pm/markets", () => {
  beforeEach(() => vi.resetModules());
  it("gives a template market its rule and leaves any other market without one", async () => {
    const { GET } = await import("../src/app/api/pm/markets/route");
    const { markets } = (await (await GET()).json()) as {
      markets: { title: string; rule?: { text: string; verifyUrl: string } }[];
    };
    const byTitle = Object.fromEntries(markets.map((m) => [m.title, m]));
    expect(byTitle[title].rule?.text).toContain("more than 3,000 pack purchases");
    expect(byTitle[title].rule?.verifyUrl).toContain("solscan.io");
    expect(byTitle["Will it rain?"].rule).toBeUndefined();
  });
});
