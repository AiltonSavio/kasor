import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildTitle } from "../src/lib/pm/rules";

const now = Math.floor(Date.now() / 1000);
const title = buildTitle({ kind: "count", day: "2099-01-01", threshold: 3000 });
const OPEN = "63o6Jd6w2jLgHk97hx2Ly5F8WxpKVt1WfAEEXqv5W3Yp";
const CLOSED = "DPaCWCsEcLSXzPqG35niadRdBQRgYj2sMnBkVatULNFo";
const FOREIGN = "EsFLs1f3HpmYRUgxw5RHLeACFvjkMLxWEV8XrgiALxf5";
const MISSING = "CTZfnAUMf9h3wzTFn3mwstTZ4oh7XK4DZqBoJLQyTRdS";
/** Still trading, but for ten minutes: a QA market the app does not offer. */
const SHORT = "7Da6WiEkqRuHNp4N2EVyYfzJXgs7BBxzr1BjMRTPqn3J";
/** A market whose question holds a word a Player never reads. */
const WORDED = "HX9MWR5xyBMUtqaseKMS1Jssq8z886YZVe4hYtdZshNs";

const market = (address: string) => ({
  market: address,
  creator: address === FOREIGN ? "someone" : "creator",
  mint: "m",
  title: address === WORDED ? "Will the Draw land today?" : title,
  start: address === SHORT ? now - 60 : now - 3600,
  end: address === CLOSED ? now - 60 : address === SHORT ? now + 540 : now + 50000,
  last: now - 100,
  liquidity: 5,
  yes: 5,
  no: 5,
  winner: address === CLOSED ? 2 : 0,
});

vi.mock("@/lib/pm/settings", () => ({ builder: "creator", marketClient: async () => ({}) }));
vi.mock("@/lib/pm/client", () => ({
  nowSeconds: () => now,
  creatorMarket: async (_client: unknown, key: { toBase58: () => string }, creator: string) => {
    const address = key.toBase58();
    if (address === MISSING) return undefined;
    const m = market(address);
    return m.creator === creator ? m : undefined;
  },
}));

const get = async (address: string) => {
  const { GET } = await import("../src/app/api/pm/markets/[market]/route");
  return GET(new Request(`http://x/api/pm/markets/${address}`), {
    params: Promise.resolve({ market: address }),
  });
};

describe("GET /api/pm/markets/<market> (ticket 99)", () => {
  beforeEach(() => vi.resetModules());
  it("answers an open market with its rule", async () => {
    const res = await get(OPEN);
    const body = (await res.json()) as { open: boolean; market: { market: string; rule?: { text: string } } };
    expect(res.status).toBe(200);
    expect([body.open, body.market.market]).toEqual([true, OPEN]);
    expect(body.market.rule?.text).toContain("more than 3,000 pack purchases");
  });
  it("answers a closed market with its result, so its screen can say how it ended", async () => {
    const body = (await (await get(CLOSED)).json()) as { open: boolean; market: { winner: number } };
    expect([body.open, body.market.winner]).toEqual([false, 2]);
  });
  it.each([
    ["a market of another creator", FOREIGN],
    ["an address with no market", MISSING],
    ["a path that is not an address", "not-a-key"],
    ["a market still trading that the app does not offer", SHORT],
    ["a market whose question a Player never reads", WORDED],
  ])("does not answer %s", async (_name, address) => {
    expect((await get(address)).status).toBe(404);
  });
});
