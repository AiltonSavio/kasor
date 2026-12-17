import { describe, expect, it } from "vitest";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { CLAIMED_TOKENS_API } from "@/lib/tokenPack/claimed";
import { createCoinGecko } from "@/server/coingecko";
import { type ClaimedPage, createClaimedTokens } from "@/server/tokenPack/claimed";
import { sharedPath } from "../worker/publicCache";
import { coinGeckoFake, MINTS } from "./support/coingeckoFake";

const RECORDED_AT = Date.parse("2026-12-02T02:44:35Z");
const KEYS = { pro: "pro-key-111", demo: "demo-key-111" };
const request = () => new Request(`https://kasor.test${CLAIMED_TOKENS_API}`);

// Two owners claimed pages: ni hao cat, ripped three times, and XORA, ripped never. CoinGecko prices both (recordings
// of 2026-12-02).
const PAGES: ClaimedPage[] = [
  {
    mint: MINTS.mihao,
    claimedAt: RECORDED_AT - 86_400_000,
    packs: 3,
    recentPacks: 2,
    volume: "75000000",
    earned: "375000",
  },
  { mint: MINTS.xora, claimedAt: RECORDED_AT, packs: 0, recentPacks: 0, volume: "0", earned: "0" },
];

function world(pages: ClaimedPage[] | Error = PAGES, refusals: Parameters<typeof coinGeckoFake>[0] = {}) {
  const fake = coinGeckoFake(refusals);
  let listed = 0;
  let now = RECORDED_AT;
  const coingecko = createCoinGecko({ keys: KEYS, fetch: fake.fetch, now: () => now });
  const route = createClaimedTokens({
    list: async () => {
      listed++;
      if (pages instanceof Error) throw pages;
      return pages;
    },
    coingecko: () => coingecko,
    now: () => now,
  });
  return {
    route,
    fake,
    listed: () => listed,
    later: (ms: number) => {
      now += ms;
    },
  };
}

describe("the claimed tokens' list", () => {
  it("gives each claimed token its name, picture, price and market cap beside its Kasor figures", async () => {
    const { route } = world();
    const answer = await route.handle(request());
    expect(answer.status).toBe(200);
    const body = await answer.json();
    expect(body.attribution).toEqual(ATTRIBUTION);
    expect(body.tokens).toEqual([
      {
        mint: MINTS.mihao,
        name: "ni hao cat",
        symbol: "mihao",
        image:
          "https://coin-images.coingecko.com/coins/images/102180225/large/g1i6vgqt2s0oe4tclnb3j8zbg8jz.?1794394690",
        priceUsd: 0.004950286033,
        marketCapUsd: 4657208.78063985,
        claimedAt: RECORDED_AT - 86_400_000,
        packs: 3,
        recentPacks: 2,
        volume: "75000000",
        earned: "375000",
      },
      expect.objectContaining({
        mint: MINTS.xora,
        symbol: "XORA",
        marketCapUsd: 10619.1873453863,
        packs: 0,
        recentPacks: 0,
        volume: "0",
        earned: "0",
      }),
    ]);
  });

  it("is shared by the edge for a minute, and asks CoinGecko once for every token, whoever visits", async () => {
    const { route, fake, listed, later } = world();
    expect(sharedPath(CLAIMED_TOKENS_API)).toBe(true);
    const first = await route.handle(request());
    expect(first.headers.get("cache-control")).toBe(
      "public, max-age=0, s-maxage=60, stale-while-revalidate=1",
    );
    for (let visitor = 0; visitor < 20; visitor++) await route.handle(request());
    expect(fake.asked).toEqual([
      `https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/multi/${MINTS.mihao},${MINTS.xora}?include=top_pools`,
    ]);
    expect(listed()).toBe(1);
    later(60_000);
    await route.handle(request());
    expect(fake.asked).toHaveLength(2);
    expect(listed()).toBe(2);
  });

  it("still lists every token and its Kasor figures when CoinGecko can't be read, kept ten seconds so an outage costs one ask per ten seconds", async () => {
    const { route, fake, listed, later } = world(PAGES, { pro: "down", demo: "down" });
    const answer = await route.handle(request());
    expect(answer.status).toBe(200);
    expect(answer.headers.get("cache-control")).toBe(
      "public, max-age=0, s-maxage=10, stale-while-revalidate=1",
    );
    const { tokens } = await answer.json();
    expect(tokens.map((t: { mint: string; packs: number }) => [t.mint, t.packs])).toEqual([
      [MINTS.mihao, 3],
      [MINTS.xora, 0],
    ]);
    expect(tokens[0]).not.toHaveProperty("priceUsd");
    expect(tokens[0].symbol).toBe("4Cxj…pump");
    const asked = fake.asked.length;
    for (let visitor = 0; visitor < 20; visitor++) await route.handle(request());
    expect(fake.asked).toHaveLength(asked);
    expect(listed()).toBe(1);
    fake.answerAgain();
    later(10_000);
    const priced = await (await route.handle(request())).json();
    expect(priced.tokens[0].priceUsd).toBe(0.004950286033);
  });

  it("says the list is away when the server that holds the pages can't be reached", async () => {
    const { route } = world(new Error("origin down"));
    const answer = await route.handle(request());
    expect(answer.status).toBe(503);
    expect(answer.headers.get("cache-control")).toBe("no-store");
  });
});
