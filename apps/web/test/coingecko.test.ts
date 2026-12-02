import { describe, expect, it } from "vitest";
import { CoinGeckoUnavailable, coinGeckoKeys, createCoinGecko, tokenImage } from "@/server/coingecko";
import { coinGeckoFake, MINTS } from "./support/coingeckoFake";

const RECORDED_AT = Date.parse("2026-12-02T02:44:35Z");
const KEYS = { pro: "pro-key-111", demo: "demo-key-111" };

describe("CoinGecko's answers, read from ticket 110's recordings", () => {
  it("gives each token's price and liquidity, in one request", async () => {
    const fake = coinGeckoFake();
    const cg = createCoinGecko({ keys: KEYS, fetch: fake.fetch, now: () => RECORDED_AT });
    const markets = await cg.markets([MINTS.sol, MINTS.mihao, MINTS.xora]);
    expect(markets.get(MINTS.mihao)).toEqual({
      symbol: "mihao",
      priceUsd: 0.004950286033,
      reserveUsd: 307001.2657096747, // "307001.2657096746829" as recorded
      image:
        "https://coin-images.coingecko.com/coins/images/102180225/large/g1i6vgqt2s0oe4tclnb3j8zbg8jz.?1794394690",
    });
    expect(markets.get(MINTS.sol)?.priceUsd).toBe(72.1905857312);
    expect(fake.asked).toEqual([
      `https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/multi/${MINTS.sol},${MINTS.mihao},${MINTS.xora}`,
    ]);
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

  it("leaves out a token CoinGecko has no market for", async () => {
    const cg = createCoinGecko({ keys: KEYS, fetch: coinGeckoFake().fetch, now: () => RECORDED_AT });
    const markets = await cg.markets([MINTS.mihao, MINTS.unknown]);
    expect(markets.has(MINTS.unknown)).toBe(false);
    expect(markets.has(MINTS.mihao)).toBe(true);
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

  it("reads the safety checks: the flags, and when the oldest of the token's pools opened", async () => {
    const cg = createCoinGecko({ keys: KEYS, fetch: coinGeckoFake().fetch, now: () => RECORDED_AT });
    // mihao's 20 listed pools: the oldest opened 2026-10-25; XORA's two: a pump.fun pool 2026-11-30 22:47 and its successor
    expect(await cg.safety(MINTS.mihao)).toEqual({
      honeypot: false,
      top10Pct: 23.8702,
      firstPoolAt: Date.parse("2026-10-25T16:43:15Z"),
    });
    expect(await cg.safety(MINTS.xora)).toEqual({
      honeypot: false,
      top10Pct: 59.6245,
      firstPoolAt: Date.parse("2026-11-30T22:47:15Z"),
    });
    expect(await cg.safety(MINTS.unknown)).toBeUndefined();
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
      `https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/multi/${MINTS.sol},${MINTS.mihao}`,
      `https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/multi/${MINTS.troll},${MINTS.unknown}`,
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
