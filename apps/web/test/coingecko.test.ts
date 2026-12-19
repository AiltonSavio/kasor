import { describe, expect, it } from "vitest";
import { CoinGeckoUnavailable, coinGeckoKeys, createCoinGecko, tokenImage } from "@/server/coingecko";
import { coinGeckoFake, MINTS } from "./support/coingeckoFake";

const RECORDED_AT = Date.parse("2026-12-02T02:44:35Z");
const KEYS = { pro: "pro-key-111", demo: "demo-key-111" };

describe("CoinGecko's answers, read from ticket 110's recordings", () => {
  it("gives each token's price, liquidity and decimals, in one request", async () => {
    const fake = coinGeckoFake();
    const cg = createCoinGecko({ keys: KEYS, fetch: fake.fetch, now: () => RECORDED_AT });
    const markets = await cg.markets([MINTS.sol, MINTS.mihao, MINTS.xora]);
    expect(markets.get(MINTS.mihao)).toEqual({
      name: "ni hao cat",
      symbol: "mihao",
      priceUsd: 0.004950286033,
      volume24hUsd: 1680016.94184404,
      marketCapUsd: 4657208.78063985,
      change24h: 2.443,
      listed: true,
      reserveUsd: 307001.2657096747,
      topPoolUsd: 286080.5691,
      decimals: 6,
      image:
        "https://coin-images.coingecko.com/coins/images/102180225/large/g1i6vgqt2s0oe4tclnb3j8zbg8jz.?1794394690",
    });
    expect(markets.get(MINTS.sol)?.priceUsd).toBe(72.1905857312);
    expect(fake.asked).toEqual([
      `https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/multi/${MINTS.sol},${MINTS.mihao},${MINTS.xora}?include=top_pools`,
    ]);
  });

  it("gives a day's change only from a top pool that prices the token itself, never one it only quotes", async () => {
    const cg = createCoinGecko({ keys: KEYS, fetch: coinGeckoFake().fetch, now: () => RECORDED_AT });
    const markets = await cg.markets([MINTS.sol, MINTS.mihao, MINTS.usdc]);
    // The deepest pools of SOL and USDC are MONERO / SOL and RIVER / USDC: their changes are MONERO's and RIVER's.
    expect(markets.get(MINTS.sol)?.priceUsd).toBe(72.1905857312);
    expect(markets.get(MINTS.sol)).not.toHaveProperty("change24h");
    expect(markets.get(MINTS.usdc)).not.toHaveProperty("change24h");
    expect(markets.get(MINTS.mihao)?.change24h).toBe(2.443);
  });

  it("keeps a token's picture only from CoinGecko's own image hosts", async () => {
    const cg = createCoinGecko({ keys: KEYS, fetch: coinGeckoFake().fetch, now: () => RECORDED_AT });
    const markets = await cg.markets([MINTS.xora]);
    expect(markets.get(MINTS.xora)?.image).toBe(
      "https://assets.geckoterminal.com/3hzzus2n9r4fesyk0d44ngyuky8t",
    );
    for (const url of [
      "missing.png",
      "http://coin-images.coingecko.com/a.png",
      "https://evil.example/a.png",
      "javascript:alert(1)",
    ])
      expect(tokenImage(url)).toBeUndefined();
  });

  it("gives a token's market cap, or its fully diluted value when CoinGecko has no market cap for it", async () => {
    const cg = createCoinGecko({ keys: KEYS, fetch: coinGeckoFake().fetch, now: () => RECORDED_AT });
    const markets = await cg.markets([MINTS.mihao, MINTS.xora]);
    expect(markets.get(MINTS.mihao)?.marketCapUsd).toBe(4657208.78063985);
    expect(markets.get(MINTS.xora)?.marketCapUsd).toBe(10619.1873453863);
  });

  it("leaves out a token CoinGecko has no market for", async () => {
    const cg = createCoinGecko({ keys: KEYS, fetch: coinGeckoFake().fetch, now: () => RECORDED_AT });
    const markets = await cg.markets([MINTS.mihao, MINTS.unknown]);
    expect(markets.has(MINTS.unknown)).toBe(false);
    expect(markets.has(MINTS.mihao)).toBe(true);
  });

  it("returns a listed token's name, symbol and image from listings() even when it has no price, reusing the markets cache", async () => {
    const asked: string[] = [];
    const cg = createCoinGecko({
      keys: KEYS,
      fetch: async (url) => {
        asked.push(String(url));
        return Response.json({
          data: [
            {
              attributes: {
                address: MINTS.mihao,
                name: "Pot Of Greed",
                symbol: "GREED",
                image_url: "https://coin-images.coingecko.com/coins/images/1/large/greed.png",
                price_usd: null,
              },
            },
          ],
        });
      },
      now: () => RECORDED_AT,
    });
    const markets = await cg.markets([MINTS.mihao, MINTS.unknown]);
    expect(markets.size).toBe(0);
    const listings = await cg.listings([MINTS.mihao, MINTS.unknown]);
    expect(asked).toHaveLength(1);
    expect(listings.get(MINTS.mihao)).toEqual({
      name: "Pot Of Greed",
      symbol: "GREED",
      image: "https://coin-images.coingecko.com/coins/images/1/large/greed.png",
    });
    expect(listings.has(MINTS.unknown)).toBe(false);
  });

  it("asks for at most 30 tokens a request", async () => {
    const fake = coinGeckoFake();
    const cg = createCoinGecko({ keys: KEYS, fetch: fake.fetch, now: () => RECORDED_AT });
    const many = Array.from(
      { length: 31 },
      (_, i) => `${MINTS.unknown.slice(0, -2)}${String(i).padStart(2, "0")}`,
    );
    await cg.markets(many);
    expect(fake.asked).toHaveLength(2);
  });

  it("reads the safety checks: trust score, authorities, holders and when the oldest pool opened", async () => {
    const cg = createCoinGecko({ keys: KEYS, fetch: coinGeckoFake().fetch, now: () => RECORDED_AT });
    expect(await cg.safety(MINTS.mihao)).toEqual({
      trustScore: 88.17079529321353,
      mintAuthority: false,
      freezeAuthority: false,
      holders: 50173,
      top10Pct: 23.8702,
      firstPoolAt: Date.parse("2026-10-25T16:43:15Z"),
    });
    expect(await cg.safety(MINTS.xora)).toEqual({
      trustScore: 56.46753246753248,
      mintAuthority: false,
      freezeAuthority: false,
      holders: 185,
      top10Pct: 59.6245,
      firstPoolAt: Date.parse("2026-11-30T22:47:15Z"),
    });
    expect(await cg.safety(MINTS.unknown)).toBeUndefined();
  });

  it("leaves out a field CoinGecko does not answer, so the verdict is judged without it", async () => {
    const fake = coinGeckoFake();
    const bare = async (url: string | URL | Request, init?: RequestInit) => {
      const res = await fake.fetch(url, init);
      if (!String(url).endsWith("/info")) return res;
      const body = (await res.json()) as { data: { attributes: Record<string, unknown> } };
      const a = body.data.attributes;
      delete a.gt_score;
      delete a.holders;
      a.mint_authority = "yes";
      a.freeze_authority = "unknown";
      return new Response(JSON.stringify(body), { status: 200 });
    };
    const cg = createCoinGecko({ keys: KEYS, fetch: bare as typeof fetch, now: () => RECORDED_AT });
    expect(await cg.safety(MINTS.mihao)).toEqual({
      mintAuthority: true,
      firstPoolAt: Date.parse("2026-10-25T16:43:15Z"),
    });
  });

  it("reads USDC's price in dollars and in the Player's currency", async () => {
    const fake = coinGeckoFake();
    const cg = createCoinGecko({ keys: KEYS, fetch: fake.fetch, now: () => RECORDED_AT });
    expect(await cg.usdcPrice("brl")).toEqual({ usd: 0.999575, local: 5.59 });
    expect(fake.asked).toEqual([
      "https://pro-api.coingecko.com/api/v3/simple/price?ids=usd-coin&vs_currencies=usd,brl",
    ]);
  });
});

describe("Solana's largest tokens", () => {
  // Recorded 2026-12-17: CoinGecko's Solana meme coins by market cap, and the Solana mint of each.
  const LISTED_AT = Date.parse("2026-12-17T04:16:29Z");
  it("names each by its Solana mint, largest market cap first, with its price and picture", async () => {
    const fake = coinGeckoFake();
    const cg = createCoinGecko({ keys: KEYS, fetch: fake.fetch, now: () => LISTED_AT });
    const largest = await cg.largest();
    expect(largest).toHaveLength(50);
    expect(largest.slice(0, 3)).toEqual([
      {
        mint: "6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN",
        name: "Official Trump",
        symbol: "TRUMP",
        image: "https://coin-images.coingecko.com/coins/images/53746/large/trump.png?1737171561",
        priceUsd: 0.809974,
        marketCapUsd: 278539510,
      },
      expect.objectContaining({ mint: "2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv", symbol: "PENGU" }),
      expect.objectContaining({ mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", symbol: "BONK" }),
    ]);
  });

  it("asks for the ranking once a minute and for the mints once a day", async () => {
    const fake = coinGeckoFake();
    let now = LISTED_AT;
    const cg = createCoinGecko({ keys: KEYS, fetch: fake.fetch, now: () => now });
    await cg.largest();
    await cg.largest();
    const paths = () => fake.asked.map((url) => new URL(url).pathname.replace("/api/v3", ""));
    expect(paths()).toEqual(["/coins/markets", "/coins/list"]);
    now += 60_000;
    await cg.largest();
    expect(paths()).toEqual(["/coins/markets", "/coins/list", "/coins/markets"]);
    now += 86_400_000;
    await cg.largest();
    expect(paths().filter((p) => p === "/coins/list")).toHaveLength(2);
  });
});

describe("the key", () => {
  it("goes in the plan's header and never in the address", async () => {
    const fake = coinGeckoFake();
    const cg = createCoinGecko({ keys: KEYS, fetch: fake.fetch, now: () => RECORDED_AT });
    await cg.usdcPrice("usd");
    expect(fake.headers[0]).toEqual({ "x-cg-pro-api-key": "pro-key-111" });
    expect(fake.asked.join(" ")).not.toContain("key-111");
  });

  it("is read from COINGECKO_PRO_API_KEY and COINGECKO_DEMO_API_KEY; an empty one is no key", () => {
    expect(coinGeckoKeys({ COINGECKO_PRO_API_KEY: "a", COINGECKO_DEMO_API_KEY: "b" })).toEqual({
      pro: "a",
      demo: "b",
    });
    expect(coinGeckoKeys({ COINGECKO_PRO_API_KEY: " ", COINGECKO_DEMO_API_KEY: "b" })).toEqual({ demo: "b" });
  });
});

describe("the Demo key as the fallback", () => {
  it("is asked when the Analyst key is refused or over its limit", async () => {
    for (const refusal of ["refused", "rate-limited", "down"] as const) {
      const fake = coinGeckoFake({ pro: refusal });
      const cg = createCoinGecko({ keys: KEYS, fetch: fake.fetch, now: () => RECORDED_AT });
      expect(await cg.usdcPrice("brl"), refusal).toEqual({ usd: 0.999575, local: 5.59 });
      expect(fake.asked[1]).toBe(
        "https://api.coingecko.com/api/v3/simple/price?ids=usd-coin&vs_currencies=usd,brl",
      );
      expect(fake.headers[1]).toEqual({ "x-cg-demo-api-key": "demo-key-111" });
    }
  });

  it("is the only one asked when there is no Analyst key", async () => {
    const fake = coinGeckoFake();
    const cg = createCoinGecko({ keys: { demo: "demo-key-111" }, fetch: fake.fetch, now: () => RECORDED_AT });
    await cg.usdcPrice("brl");
    expect(fake.asked).toHaveLength(1);
    expect(fake.headers[0]).toEqual({ "x-cg-demo-api-key": "demo-key-111" });
  });

  it("is not asked for a token CoinGecko does not know: a 404 is an answer", async () => {
    const fake = coinGeckoFake();
    const cg = createCoinGecko({ keys: KEYS, fetch: fake.fetch, now: () => RECORDED_AT });
    await cg.safety(MINTS.unknown);
    // its /info and /pools, both 404 from the Analyst key
    expect(fake.asked.every((u) => u.startsWith("https://pro-api.coingecko.com/"))).toBe(true);
    expect(fake.asked).toHaveLength(2);
  });

  it("fails as unavailable when both keys are refused, or there is no key at all", async () => {
    const both = createCoinGecko({
      keys: KEYS,
      fetch: coinGeckoFake({ pro: "rate-limited", demo: "rate-limited" }).fetch,
      now: () => RECORDED_AT,
    });
    await expect(both.usdcPrice("brl")).rejects.toBeInstanceOf(CoinGeckoUnavailable);
    const fake = coinGeckoFake();
    const none = createCoinGecko({ keys: {}, fetch: fake.fetch, now: () => RECORDED_AT });
    await expect(none.usdcPrice("brl")).rejects.toBeInstanceOf(CoinGeckoUnavailable);
    expect(fake.asked).toEqual([]);
  });
});

describe("the cache", () => {
  it("answers the same question again for a minute without asking CoinGecko", async () => {
    const fake = coinGeckoFake();
    let now = RECORDED_AT;
    const cg = createCoinGecko({ keys: KEYS, fetch: fake.fetch, now: () => now });
    await cg.usdcPrice("brl");
    now += 59_000;
    await cg.usdcPrice("brl");
    expect(fake.asked).toHaveLength(1);
    now += 2_000;
    await cg.usdcPrice("brl");
    expect(fake.asked).toHaveLength(2);
  });

  it("keeps each token's market apart, so a second wallet only asks for the tokens not yet known", async () => {
    const fake = coinGeckoFake();
    const cg = createCoinGecko({ keys: KEYS, fetch: fake.fetch, now: () => RECORDED_AT });
    await cg.markets([MINTS.sol, MINTS.mihao]);
    await cg.markets([MINTS.sol, MINTS.troll, MINTS.unknown]);
    await cg.markets([MINTS.unknown]);
    expect(fake.asked).toEqual([
      `https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/multi/${MINTS.sol},${MINTS.mihao}?include=top_pools`,
      `https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/multi/${MINTS.troll},${MINTS.unknown}?include=top_pools`,
    ]);
  });

  it("keeps safety checks for five minutes", async () => {
    const fake = coinGeckoFake();
    let now = RECORDED_AT;
    const cg = createCoinGecko({ keys: KEYS, fetch: fake.fetch, now: () => now });
    await cg.safety(MINTS.mihao);
    now += 299_000;
    await cg.safety(MINTS.mihao);
    expect(fake.asked).toHaveLength(2);
    now += 2_000;
    await cg.safety(MINTS.mihao);
    expect(fake.asked).toHaveLength(4);
  });

  it("never keeps a failure: the next question asks again", async () => {
    const fake = coinGeckoFake({ pro: "rate-limited", demo: "rate-limited" });
    const cg = createCoinGecko({ keys: KEYS, fetch: fake.fetch, now: () => RECORDED_AT });
    await expect(cg.usdcPrice("brl")).rejects.toBeInstanceOf(CoinGeckoUnavailable);
    fake.answerAgain();
    expect(await cg.usdcPrice("brl")).toEqual({ usd: 0.999575, local: 5.59 });
  });
});

// Ana types "bonk". CoinGecko's pool search (recorded 2026-12-11) finds pools on four networks: Bonk is a Solana token,
// and other tokens named Bonk trade on BNB Chain, Ethereum and Base. Each is told apart by its network and address.
describe("searching by name or ticker", () => {
  const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

  it("lists each matching token once, by network and full address, deepest first", async () => {
    const cg = createCoinGecko({ keys: KEYS, fetch: coinGeckoFake().fetch, now: () => RECORDED_AT });
    const found = await cg.search("bonk");
    expect(found.map((t) => `${t.network} ${t.symbol}`).sort()).toEqual([
      "base Bonk",
      "bsc Bonk",
      "eth Bonk",
      "solana Bonk",
      "solana LetsBONK",
      "solana SAVIOUR",
    ]);
    expect(found.map((t) => t.symbol)).not.toContain("SOL");
    expect(found.map((t) => t.symbol)).not.toContain("USDT");
    expect(found.find((t) => t.network === "solana")).toMatchObject({
      network: "solana",
      address: BONK,
      name: "Bonk",
      symbol: "Bonk",
      decimals: 5,
    });
    expect(found.find((t) => t.network === "solana")?.image).toMatch(
      /^https:\/\/coin-images\.coingecko\.com\//,
    );
    const depths = found.map((t) => t.liquidityUsd);
    expect(depths).toEqual([...depths].sort((a, b) => b - a));
  });

  it("asks CoinGecko once a minute for the same words, whatever their case", async () => {
    const fake = coinGeckoFake();
    let now = RECORDED_AT;
    const cg = createCoinGecko({ keys: KEYS, fetch: fake.fetch, now: () => now });
    await cg.search("bonk");
    now += 59_000;
    await cg.search(" BONK ");
    expect(fake.asked).toEqual([
      "https://pro-api.coingecko.com/api/v3/onchain/search/pools?query=bonk&include=base_token%2Cquote_token&page=1",
    ]);
    now += 2_000;
    await cg.search("bonk");
    expect(fake.asked).toHaveLength(2);
  });
});
