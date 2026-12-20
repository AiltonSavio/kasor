import { describe, expect, it } from "vitest";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { CLAIMED_TOKENS_API } from "@/lib/tokenPack/claimed";
import { createCoinGecko } from "@/server/coingecko";
import { type ClaimedPage, createClaimedTokens } from "@/server/tokenPack/claimed";
import { sharedPath } from "../worker/publicCache";
import { coinGeckoFake, MINTS } from "./support/coingeckoFake";

const RECORDED_AT = Date.parse("2026-12-02T02:44:35Z");
const KEYS = { pro: "pro-key-111", demo: "demo-key-111" };
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const request = () => new Request(`https://kasor.test${CLAIMED_TOKENS_API}`);

// Two owners claimed pages: ni hao cat, ripped three times, and XORA, ripped never. CoinGecko prices both (recordings
// of 2026-12-02).
const PAGES: ClaimedPage[] = [
  {
    mint: MINTS.mihao,
    claimed: true,
    claimedAt: RECORDED_AT - 86_400_000,
    packs: 3,
    recentPacks: 2,
    volume: "75000000",
  },
  {
    mint: MINTS.xora,
    claimed: true,
    claimedAt: RECORDED_AT,
    packs: 0,
    recentPacks: 0,
    volume: "0",
  },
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
    expect(body.tokens.slice(0, 2)).toEqual([
      {
        mint: MINTS.mihao,
        name: "ni hao cat",
        symbol: "mihao",
        image:
          "https://coin-images.coingecko.com/coins/images/102180225/large/g1i6vgqt2s0oe4tclnb3j8zbg8jz.?1794394690",
        priceUsd: 0.004950286033,
        marketCapUsd: 4657208.78063985,
        claimed: true,
        claimedAt: RECORDED_AT - 86_400_000,
        packs: 3,
        recentPacks: 2,
        volume: "75000000",
      },
      expect.objectContaining({
        mint: MINTS.xora,
        symbol: "XORA",
        marketCapUsd: 10619.1873453863,
        packs: 0,
        recentPacks: 0,
        volume: "0",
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
    expect(Number(first.headers.get("x-kasor-refresh-at"))).toBe(RECORDED_AT + 30_000);
    for (let visitor = 0; visitor < 20; visitor++) await route.handle(request());
    expect(fake.asked.map((url) => new URL(url).pathname.replace("/api/v3", ""))).toEqual([
      `/onchain/networks/solana/tokens/multi/${MINTS.mihao},${MINTS.xora}`,
      "/coins/markets",
      "/coins/list",
    ]);
    expect(listed()).toBe(1);
    later(60_000);
    await route.handle(request());
    // The mints of the largest tokens are kept a day.
    expect(fake.asked).toHaveLength(5);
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

  it("fills two pages with Solana's largest tokens Kasor has no figures for, largest first, each unclaimed at zero", async () => {
    const { route } = world([
      ...PAGES,
      // Packs were opened for BONK from no page.
      { mint: BONK, claimed: false, packs: 4, recentPacks: 1, volume: "100000000" },
    ]);
    const { tokens } = await (await route.handle(request())).json();
    expect(tokens).toHaveLength(24);
    expect(tokens[2]).toMatchObject({
      mint: BONK,
      symbol: "BONK",
      claimed: false,
      packs: 4,
      priceUsd: 0.00000185,
    });
    expect(tokens.slice(3, 5)).toEqual([
      {
        mint: "6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN",
        name: "Official Trump",
        symbol: "TRUMP",
        image: "https://coin-images.coingecko.com/coins/images/53746/large/trump.png?1737171561",
        priceUsd: 0.809974,
        marketCapUsd: 278539510,
        claimed: false,
        packs: 0,
        recentPacks: 0,
        volume: "0",
      },
      expect.objectContaining({ symbol: "PENGU", claimed: false, packs: 0 }),
    ]);
    expect(new Set(tokens.map((t: { mint: string }) => t.mint)).size).toBe(24);
  });

  it("says the list is away when the server that holds the pages can't be reached", async () => {
    const { route } = world(new Error("origin down"));
    const answer = await route.handle(request());
    expect(answer.status).toBe(503);
    expect(answer.headers.get("cache-control")).toBe("no-store");
  });
});

it("hands on only the list's own figures when an older server still sends what each owner earned", async () => {
  const older = PAGES.map((page) => ({ ...page, earned: "375000" }));
  const body = await (await world(older).route.handle(request())).json();
  expect(body.tokens.length).toBeGreaterThan(1);
  for (const token of body.tokens) expect(token).not.toHaveProperty("earned");
});

it("names a listed-but-unpriced claimed token from CoinGecko's listing, leaving price and market cap absent", async () => {
  const GREED = "B8iB88kKJvwjba3fAqFA6dX4WTLRHvguJw7HCKCpump";
  const fake = coinGeckoFake();
  const asked: string[] = [];
  const cg = createCoinGecko({
    keys: KEYS,
    now: () => RECORDED_AT,
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      const s = String(url);
      asked.push(s);
      if (s.includes("/onchain/networks/solana/tokens/multi/")) {
        return Response.json({
          data: [
            {
              attributes: {
                address: GREED,
                name: "Pot Of Greed",
                symbol: "GREED",
                image_url: "https://coin-images.coingecko.com/coins/images/999/large/greed.png",
                price_usd: null,
              },
            },
          ],
        });
      }
      return fake.fetch(url, init);
    }) as typeof fetch,
  });
  const route = createClaimedTokens({
    list: async () => [
      { mint: GREED, claimed: true, claimedAt: RECORDED_AT, packs: 0, recentPacks: 0, volume: "0" },
    ],
    coingecko: () => cg,
    now: () => RECORDED_AT,
  });
  const body = await (await route.handle(request())).json();
  expect(body.tokens[0]).toEqual({
    mint: GREED,
    name: "Pot Of Greed",
    symbol: "GREED",
    image: "https://coin-images.coingecko.com/coins/images/999/large/greed.png",
    claimed: true,
    claimedAt: RECORDED_AT,
    packs: 0,
    recentPacks: 0,
    volume: "0",
  });
  expect(body.tokens[0]).not.toHaveProperty("priceUsd");
  expect(body.tokens[0]).not.toHaveProperty("marketCapUsd");
  expect(asked.filter((u) => u.includes("/tokens/multi/"))).toHaveLength(1);
});

it("falls back to on-chain metadata for a claimed token CoinGecko does not list at all", async () => {
  const GREED = "B8iB88kKJvwjba3fAqFA6dX4WTLRHvguJw7HCKCpump";
  const fake = coinGeckoFake();
  const cg = createCoinGecko({ keys: KEYS, fetch: fake.fetch, now: () => RECORDED_AT });
  const route = createClaimedTokens({
    list: async () => [
      { mint: GREED, claimed: true, claimedAt: RECORDED_AT, packs: 0, recentPacks: 0, volume: "0" },
    ],
    coingecko: () => cg,
    metadata: {
      read: async (mint) =>
        mint === GREED
          ? { name: "Pot Of Greed", symbol: "GREED", imageUrl: "https://ipfs.io/ipfs/QmGreed" }
          : undefined,
    },
    now: () => RECORDED_AT,
  });
  const body = await (await route.handle(request())).json();
  expect(body.tokens[0]).toEqual({
    mint: GREED,
    name: "Pot Of Greed",
    symbol: "GREED",
    image: `/api/tokens/image?mint=${GREED}`,
    fromMetadata: true,
    claimed: true,
    claimedAt: RECORDED_AT,
    packs: 0,
    recentPacks: 0,
    volume: "0",
  });
  expect(body.tokens[0]).not.toHaveProperty("priceUsd");
  expect(body.tokens[0]).not.toHaveProperty("marketCapUsd");
});
