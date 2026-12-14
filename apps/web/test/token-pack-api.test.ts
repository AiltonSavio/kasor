import { afterEach, describe, expect, it, vi } from "vitest";
import type { Pack } from "@/lib/packs";
import { catalogueKeeper, readFreshCatalogue } from "@/server/catalogueStore";
import { createCoinGecko } from "@/server/coingecko";
import { createLimiter } from "@/server/limiter";
import { createTokenPackApi } from "@/server/tokenPack/api";
import { CATALOGUE_REFRESH_AGE_MS } from "@/server/tokenPack/eligibility";
import { coinGeckoFake, MINTS, type Refusal } from "./support/coingeckoFake";

// The three addresses the token screens read: a token by its mint, tokens by words, and the Packs for a token.
const RECORDED_AT = Date.parse("2026-12-02T02:44:35Z");

function api(
  over: {
    refuse?: Refusal;
    keys?: boolean;
    perMinute?: number;
    fetch?: typeof fetch;
    catalogue?: () => Promise<{ at: number; packs: Pack[] } | undefined>;
  } = {},
) {
  const fake = coinGeckoFake(over.refuse ? { pro: over.refuse } : {});
  const local = createLimiter({ windowMs: 60_000, max: over.perMinute ?? 30, now: () => RECORDED_AT });
  const handlers = createTokenPackApi({
    coingecko:
      over.keys === false
        ? undefined
        : () =>
            createCoinGecko({
              keys: { pro: "pro-key-111" },
              fetch: over.fetch ?? fake.fetch,
              now: () => RECORDED_AT,
            }),
    routes: async () => ({ kind: "checked", at: RECORDED_AT, upTo: 0n, quotes: [] }),
    catalogue: over.catalogue ?? (async () => ({ at: RECORDED_AT, packs: [] })),
    stock: async () => ({ stock: () => undefined, stale: () => undefined }),
    network: "devnet",
    now: () => RECORDED_AT,
    limiter: { hit: async (key) => local.hit(key) },
  });
  return { handlers, fake };
}

const get = (path: string, ip = "1.2.3.4") =>
  new Request(`http://localhost${path}`, { headers: { "x-forwarded-for": ip } });

describe("GET /api/tokens/<mint>/ticker", () => {
  it("answers mihao's name, ticker, picture, price and day's change, kept for a minute", async () => {
    const res = await api().handlers.ticker(get(`/api/tokens/${MINTS.mihao}/ticker`), MINTS.mihao);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(await res.json()).toEqual({
      mint: MINTS.mihao,
      name: "ni hao cat",
      symbol: "mihao",
      image:
        "https://coin-images.coingecko.com/coins/images/102180225/large/g1i6vgqt2s0oe4tclnb3j8zbg8jz.?1794394690",
      priceUsd: 0.004950286033,
      change24h: 2.443,
    });
  });

  it("leaves the change out where only a pool quoting the token states one, and refuses an unknown mint", async () => {
    const { handlers } = api();
    expect(await (await handlers.ticker(get("/"), MINTS.sol)).json()).not.toHaveProperty("change24h");
    expect((await handlers.ticker(get("/"), MINTS.unknown)).status).toBe(404);
    expect((await handlers.ticker(get("/"), "FROG")).status).toBe(400);
  });
});

describe("GET /api/tokens/<mint>", () => {
  it("answers mihao's identity, kept for a minute by any cache", async () => {
    const res = await api().handlers.identity(get(`/api/tokens/${MINTS.mihao}`), MINTS.mihao);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(await res.json()).toMatchObject({
      network: "mainnet",
      mint: MINTS.mihao,
      symbol: "mihao",
      decimals: 6,
    });
  });

  it("answers 404 UNKNOWN_TOKEN for a mint CoinGecko lists no market for", async () => {
    const res = await api().handlers.identity(get(`/api/tokens/${MINTS.unknown}`), MINTS.unknown);
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ code: "UNKNOWN_TOKEN" });
  });

  it("tells Ana a known mint has no price and lets her retry, including on repeated searches and shared links", async () => {
    const { handlers } = api({
      fetch: async (url) =>
        String(url).includes("/simple/price")
          ? coinGeckoFake().fetch(url)
          : Response.json({ data: [{ attributes: { address: MINTS.mihao, decimals: 6, price_usd: null } }] }),
    });
    for (const response of [
      await handlers.identity(get(`/api/tokens/${MINTS.mihao}`), MINTS.mihao),
      await handlers.find(get(`/api/tokens/find?q=${MINTS.mihao}`)),
      await handlers.packs(get(`/api/tokens/${MINTS.mihao}/packs`), MINTS.mihao),
    ]) {
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({
        code: "NO_PRICE",
        error: expect.stringMatching(/no price for this token.*try again/i),
      });
    }
  });

  it("names the unpriced token on its page: its name, ticker and logo come with the refusal", async () => {
    const image = "https://coin-images.coingecko.com/coins/images/1/small/frog.png";
    const { handlers } = api({
      fetch: async () =>
        Response.json({
          data: [
            {
              attributes: {
                address: MINTS.mihao,
                name: "Moonfrog",
                symbol: "FROG",
                image_url: image,
                decimals: 6,
                price_usd: null,
              },
            },
          ],
        }),
    });
    const res = await handlers.identity(get(`/api/tokens/${MINTS.mihao}`), MINTS.mihao);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({
      code: "NO_PRICE",
      token: { mint: MINTS.mihao, name: "Moonfrog", symbol: "FROG", image },
    });
  });

  it("answers 400 INVALID_MINT for words that are no Solana address, asking CoinGecko nothing", async () => {
    const { handlers, fake } = api();
    const res = await handlers.identity(get("/api/tokens/FROG"), "FROG");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ code: "INVALID_MINT", error: "That is not a Solana token address." });
    expect(fake.asked).toEqual([]);
  });

  it("answers 503 PRICES_UNAVAILABLE when CoinGecko can't be read, and when the server has no key", async () => {
    for (const handlers of [api({ refuse: "down" }).handlers, api({ keys: false }).handlers]) {
      const res = await handlers.identity(get(`/api/tokens/${MINTS.mihao}`), MINTS.mihao);
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ code: "PRICES_UNAVAILABLE" });
    }
  });
});

describe("GET /api/tokens/find", () => {
  it("answers the matches for the words, never stored by a cache", async () => {
    const res = await api().handlers.find(get("/api/tokens/find?q=bonk"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body.tokens[0]).toMatchObject({ chain: "Solana", symbol: "Bonk", supported: true });
  });

  it("refuses words longer than a name could be", async () => {
    const res = await api().handlers.find(get(`/api/tokens/find?q=${"a".repeat(65)}`));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "TOO_LONG" });
  });

  it("refuses a visitor past the limit, telling them when to come back", async () => {
    const { handlers } = api({ perMinute: 2 });
    await handlers.find(get("/api/tokens/find?q=bonk"));
    await handlers.find(get("/api/tokens/find?q=bonk"));
    const third = await handlers.find(get("/api/tokens/find?q=bonk"));
    expect(third.status).toBe(429);
    expect(third.headers.get("retry-after")).toBe("60");
    expect(await third.json()).toMatchObject({ code: "TOO_MANY" });
    expect((await handlers.find(get("/api/tokens/find?q=bonk", "5.6.7.8"))).status).toBe(200);
  });
});

describe("GET /api/tokens/<mint>/packs", () => {
  it("answers the report with its amounts as text, never stored by a cache", async () => {
    const res = await api().handlers.packs(get(`/api/tokens/${MINTS.mihao}/packs`), MINTS.mihao);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toMatchObject({ token: { symbol: "mihao" }, packs: [], swapsLive: false });
  });

  // Reproduced on beta 2026-12-13: the first read after a quiet minute refused every Pack with "Pack stock needs a
  // fresh check", because the stored list was rebuilt only after the answer.
  describe("after the Pack list sat unread for over a minute", () => {
    afterEach(() => vi.restoreAllMocks());
    const quiet = (build: () => Promise<Pack[]>) => {
      vi.spyOn(Date, "now").mockReturnValue(RECORDED_AT);
      const keeper = catalogueKeeper({
        read: async () => ({ at: RECORDED_AT - 61_000, packs: [] }),
        write: async () => undefined,
      });
      return api({
        catalogue: () =>
          readFreshCatalogue(keeper, build, () => undefined, { maxAgeMs: CATALOGUE_REFRESH_AGE_MS }),
      }).handlers;
    };

    it("refreshes the list inside the request and answers without a problem", async () => {
      const res = await quiet(async () => []).packs(get(`/api/tokens/${MINTS.usdc}/packs`), MINTS.usdc);
      expect(res.status).toBe(200);
      expect(await res.json()).not.toHaveProperty("problem");
    });

    it("says what the Player can do when the list really cannot be read", async () => {
      const res = await quiet(async () => {
        throw new Error("machine list unavailable");
      }).packs(get(`/api/tokens/${MINTS.usdc}/packs`), MINTS.usdc);
      const { problem } = await res.json();
      expect(problem).toMatch(/reload/i);
      expect(problem).not.toMatch(/fresh check/i);
    });
  });

  it("answers 404 UNKNOWN_TOKEN for an unknown mint", async () => {
    const res = await api().handlers.packs(get(`/api/tokens/${MINTS.unknown}/packs`), MINTS.unknown);
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ code: "UNKNOWN_TOKEN" });
  });
});
