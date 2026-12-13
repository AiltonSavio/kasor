// Pack or Pump's coin reads, through the route handlers, on CoinGecko answers recorded 2026-12-11 (Demo plan).
// Expected figures were worked out separately from the same recordings (hourly closes, an hour with no trade keeps the
// last close, every 72-hour hold in the last 720 closed hours).
import { describe, expect, it } from "vitest";
import { createCoinGecko } from "@/server/coingecko";
import { createCoinRoutes } from "@/server/coinRangeRoute";
import { sharedPath } from "../worker/publicCache";
import hoursCot from "./fixtures/coingecko/coin-range/hours-cot.json";
import hoursEtchy from "./fixtures/coingecko/coin-range/hours-etchy.json";
import hoursFunny from "./fixtures/coingecko/coin-range/hours-funny.json";
import hoursPenguin from "./fixtures/coingecko/coin-range/hours-penguin.json";
import hoursPoppy from "./fixtures/coingecko/coin-range/hours-poppy.json";
import hoursPunch from "./fixtures/coingecko/coin-range/hours-punch.json";
import hoursTwo from "./fixtures/coingecko/coin-range/hours-two.json";
import tokenCot from "./fixtures/coingecko/coin-range/token-cot.json";
import tokenEtchy from "./fixtures/coingecko/coin-range/token-etchy.json";
import tokenFunny from "./fixtures/coingecko/coin-range/token-funny.json";
import tokenNoPool from "./fixtures/coingecko/coin-range/token-no-pool.json";
import tokenPenguin from "./fixtures/coingecko/coin-range/token-penguin.json";
import tokenPoppy from "./fixtures/coingecko/coin-range/token-poppy.json";
import tokenPunch from "./fixtures/coingecko/coin-range/token-punch.json";
import tokenTwo from "./fixtures/coingecko/coin-range/token-two.json";
import tokenUnknown from "./fixtures/coingecko/coin-range/token-unknown.json";
import trending from "./fixtures/coingecko/coin-range/trending-pools.json";

const RECORDED_AT = Date.parse("2026-12-11T16:05:00Z");
const COINS = {
  punch: "NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump",
  etchy: "GM8EysYT8NRSsoULdeYShbRsUdhoUoiB9EN4eW3YETCH",
  two: "7jHGjfwer6d7eMjvPuHJdxpRxsQk7TDZ7BxVyHEFpump",
  unknown: "6Mv4hEyudmHQNSsPwAsgKd2amDwumto6GMjE1iWpgQX8",
  noPool: "4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump",
  poppy: "6SjiDj8z9BrMdUCiYAYbJ4pqGM2ofpgWpKd8fuTG1qu8",
  penguin: "8Jx8AAHj86wbQgUTjGuj6GTTL5Ps3cqxKRTvpaJApump",
  funny: "GVzhPxhxLNBvV7jQJBBa5RvzGexxm6PxcE2NGohLpump",
  cot: "5kqi4kDq56H9UfHq14jXtmy189zpyxaYdXCQ4qHvDtHW",
} as const;
const TOKENS: Record<string, unknown> = {
  [COINS.punch]: tokenPunch,
  [COINS.etchy]: tokenEtchy,
  [COINS.two]: tokenTwo,
  [COINS.noPool]: tokenNoPool,
  [COINS.poppy]: tokenPoppy,
  [COINS.penguin]: tokenPenguin,
  [COINS.funny]: tokenFunny,
  [COINS.cot]: tokenCot,
};
const ETCHY_POOL = "3AVWFgZ2urZH62b7Lh7nSGjgymrmdb8N9LELvJ6vDmoN";
const HOURS: Record<string, unknown> = {
  A6KHMiFzn9AM7VKBtVP4fZNY9bCo2jP63R9dphaW1vrq: hoursPunch,
  [ETCHY_POOL]: hoursEtchy,
  HdngvFTYVLFETcmv5ND3G3upH4yNR5r6NLyFUJtYD5mo: hoursTwo,
  GR2Fb1RPzX6xqwFEx1TF3hNAuckDhxvG21Vqf2yNz5JL: hoursPoppy,
  DRAf8QxQY86h7yeHdo9GytXAF6GoTTT8oZjknwXV6dCS: hoursPenguin,
  DNbigxWkHfPoV3e2VXgdAFD1vNHu1tkhNB7qBxYAUFgc: hoursFunny,
  "9rJezwX6hSnWFgkqtn7sr9nE2ubsz4xEMXnoeFbRrWE9": hoursCot,
};

const json = (body: unknown, status = 200) => Response.json(body, { status });

function recordedCoinGecko(options: { down?: boolean; noHours?: boolean } = {}) {
  const asked: string[] = [];
  const fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    asked.push(`${url.pathname.replace(/^\/api\/v3/, "")}${url.search}`);
    if (options.down) throw new TypeError("fetch failed");
    const path = url.pathname.replace(/^\/api\/v3/, "");
    if (path === "/onchain/networks/solana/trending_pools") return json(trending);
    const token = /^\/onchain\/networks\/solana\/tokens\/([^/]+)$/.exec(path)?.[1];
    if (token) return TOKENS[token] ? json(TOKENS[token]) : json(tokenUnknown, 404);
    const pool = /^\/onchain\/networks\/solana\/pools\/([^/]+)\/ohlcv\/hour$/.exec(path)?.[1];
    if (pool && options.noHours) return json({ data: { attributes: { ohlcv_list: [] } } });
    if (pool && HOURS[pool]) return json(HOURS[pool]);
    return json(tokenUnknown, 404);
  }) as typeof globalThis.fetch;
  return { fetch, asked };
}

function routes(
  options: { down?: boolean; noHours?: boolean; perMinute?: number; clock?: { at: number } } = {},
) {
  const cg = recordedCoinGecko(options);
  const clock = options.clock ?? { at: RECORDED_AT };
  const handlers = createCoinRoutes({
    coingecko: () => createCoinGecko({ keys: { demo: "d" }, fetch: cg.fetch, now: () => clock.at }),
    now: () => clock.at,
    ...(options.perMinute ? { perMinute: options.perMinute } : {}),
  });
  return { ...handlers, asked: cg.asked };
}

const request = (path: string, ip = "1.2.3.4") =>
  new Request(`http://localhost${path}`, { headers: { "x-forwarded-for": ip } });

async function rangeOf(r: ReturnType<typeof routes>, coin: string, ip?: string) {
  const res = await r.range(request(`/api/coins/${coin}/range`, ip), coin);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

describe("GET /api/coins/<coin>/range", () => {
  it("measures every three-day hold of a coin with 30 days of prices: worst, typical, best and how many", async () => {
    const { status, body } = await rangeOf(routes(), COINS.punch);
    expect(status).toBe(200);
    expect(body).toMatchObject({
      state: "measured",
      coin: { mint: COINS.punch, symbol: "Punch" },
      pool: { address: "A6KHMiFzn9AM7VKBtVP4fZNY9bCo2jP63R9dphaW1vrq", name: "Punch / SOL", dex: "pumpswap" },
      holds: 648,
      hours: 720,
      fromSec: 1794412800 + 3600,
      toSec: 1797001200 + 3600,
    });
    expect((body.worst as number) * 25).toBeCloseTo(11.3592, 3);
    expect((body.typical as number) * 25).toBeCloseTo(24.8854, 3);
    expect((body.best as number) * 25).toBeCloseTo(757.0469, 2);
  });

  it("measures a coin under 30 days old from the hours it has, and says how many", async () => {
    const { status, body } = await rangeOf(routes(), COINS.etchy);
    expect(status).toBe(200);
    expect(body).toMatchObject({ state: "measured", holds: 428, hours: 500, pool: { dex: "meteora" } });
    expect((body.worst as number) * 25).toBeCloseTo(24.2203, 3);
    expect((body.typical as number) * 25).toBeCloseTo(25, 3);
    expect((body.best as number) * 25).toBeCloseTo(123.8263, 2);
  });

  it("gives no figures for a coin too new to hold three days", async () => {
    const { status, body } = await rangeOf(routes(), COINS.two);
    expect(status).toBe(200);
    expect(body).toMatchObject({ state: "too-new", hours: 52, coin: { symbol: "TWO" } });
    expect(body).not.toHaveProperty("typical");
  });

  it("says when CoinGecko knows no coin at the address", async () => {
    const { status, body } = await rangeOf(routes(), COINS.unknown);
    expect(status).toBe(200);
    expect(body).toEqual({ state: "unknown" });
  });

  it("says when the coin has no pool to read prices from", async () => {
    const { status, body } = await rangeOf(routes(), COINS.noPool);
    expect(status).toBe(200);
    expect(body).toMatchObject({ state: "no-pool", coin: { symbol: "Punch" } });
  });

  it("refuses what is not a Solana address without asking CoinGecko", async () => {
    const r = routes();
    const res = await r.range(request("/api/coins/hello/range"), "hello");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "That is not a Solana address." });
    expect(r.asked).toEqual([]);
  });

  it("answers 503 with its own sentence when CoinGecko is unreachable", async () => {
    const { status, body } = await rangeOf(routes({ down: true }), COINS.punch);
    expect(status).toBe(503);
    expect(body).toEqual({ error: "CoinGecko can't be read right now. Try again in a minute." });
  });

  it("keeps a coin's range for an hour: a second ask within it reads nothing", async () => {
    const clock = { at: RECORDED_AT };
    const r = routes({ clock });
    await rangeOf(r, COINS.punch);
    const first = r.asked.length;
    clock.at += 59 * 60_000;
    await rangeOf(r, COINS.punch, "5.6.7.8");
    expect(r.asked.length).toBe(first);
    clock.at += 2 * 60_000;
    await rangeOf(r, COINS.punch, "5.6.7.8");
    expect(r.asked.length).toBeGreaterThan(first);
  });

  it("keeps an address with no coin only ten minutes: CoinGecko may index it minutes later", async () => {
    const clock = { at: RECORDED_AT };
    const r = routes({ clock });
    await rangeOf(r, COINS.unknown);
    clock.at += 9 * 60_000;
    await rangeOf(r, COINS.unknown);
    expect(r.asked.length).toBe(1);
    clock.at += 2 * 60_000;
    await rangeOf(r, COINS.unknown);
    expect(r.asked.length).toBe(2);
  });

  it("says a pool with no candles has no prices to measure", async () => {
    const { body } = await rangeOf(routes({ noHours: true }), COINS.punch);
    expect(body).toMatchObject({ state: "no-pool", coin: { symbol: "Punch" } });
  });

  it("limits one visitor's reads to ten a minute by default, like the token verdicts", async () => {
    const r = routes();
    for (let i = 0; i < 10; i++) expect((await rangeOf(r, COINS.punch)).status).toBe(200);
    expect((await rangeOf(r, COINS.punch)).status).toBe(429);
  });

  it("limits one visitor's reads", async () => {
    const r = routes({ perMinute: 2 });
    expect((await rangeOf(r, COINS.punch)).status).toBe(200);
    expect((await rangeOf(r, COINS.etchy)).status).toBe(200);
    const third = await rangeOf(r, COINS.two);
    expect(third.status).toBe(429);
    expect(third.body.error).toMatch(/^Too many requests/);
    expect((await rangeOf(r, COINS.two, "9.9.9.9")).status).toBe(200);
  });

  it("asks for 721 hourly candles of the coin's deepest pool in dollars: 720 closed hours and the one still open", async () => {
    const r = routes();
    await rangeOf(r, COINS.etchy);
    expect(r.asked).toContain(
      `/onchain/networks/solana/pools/${ETCHY_POOL}/ohlcv/hour?aggregate=1&limit=721&currency=usd&token=${COINS.etchy}`,
    );
  });
});

describe("GET /api/coins/trending", () => {
  it("offers only the trending coins it can measure, each with its range, in CoinGecko's order", async () => {
    const r = routes();
    const res = await r.trending(request("/api/coins/trending"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      coins: { mint: string; symbol: string; range: { state: string; holds: number } }[];
    };
    // Poppy's pool is 97 closed hours old (25 holds), FUNNY's 242 (170), CoT's 499 (427); LDR (58 hours) is left out.
    expect(body.coins.map((c) => [c.symbol, c.range.state, c.range.holds])).toEqual([
      ["Punch", "measured", 648],
      ["Poppy", "measured", 25],
      ["ETCHY", "measured", 428],
      ["PENGUIN", "measured", 648],
      ["FUNNY", "measured", 170],
      ["CoT", "measured", 427],
    ]);
  });

  it("carries each trending pool's 24 hour price change", async () => {
    const res = await routes().trending(request("/api/coins/trending"));
    const body = (await res.json()) as { coins: { symbol: string; change24h?: number }[] };
    expect(body.coins[0]).toMatchObject({ symbol: "Punch", change24h: 575.223 });
    expect(body.coins.every((c) => typeof c.change24h === "number")).toBe(true);
  });

  it("never reads a coin whose trending pool is younger than three days and a few hours", async () => {
    const r = routes();
    await r.trending(request("/api/coins/trending"));
    // TWO's pool opened 52 hours before; bob, MOONCAT, QEPE and BITPE are younger still.
    for (const young of [COINS.two, "A3H3i6NApqJhuW17dXV6jdfKcJPmrRdz9dyAufWBXqnD"])
      expect(r.asked.some((path) => path.includes(young))).toBe(false);
  });

  it("hands a chip's range to the range read, so a tap on it asks CoinGecko nothing", async () => {
    const r = routes();
    await r.trending(request("/api/coins/trending"));
    const before = r.asked.length;
    expect((await rangeOf(r, COINS.punch)).body).toMatchObject({ state: "measured", holds: 648 });
    expect(r.asked.length).toBe(before);
  });

  it("keeps the list for ten minutes", async () => {
    const clock = { at: RECORDED_AT };
    const r = routes({ clock });
    await r.trending(request("/api/coins/trending"));
    const first = r.asked.length;
    clock.at += 9 * 60_000;
    await r.trending(request("/api/coins/trending"));
    expect(r.asked.length).toBe(first);
  });

  it("answers 503 with its own sentence when CoinGecko is unreachable", async () => {
    const res = await routes({ down: true }).trending(request("/api/coins/trending"));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "CoinGecko can't be read right now. Try again in a minute." });
  });
});

describe("the edge", () => {
  it("shares both reads, which are the same for every visitor", async () => {
    expect(sharedPath("/api/coins/trending")).toBe(true);
    expect(sharedPath(`/api/coins/${COINS.punch}/range`)).toBe(true);
    expect(sharedPath("/api/coins/hello/range")).toBe(false);
    const res = await routes().range(request(`/api/coins/${COINS.punch}/range`), COINS.punch);
    expect(res.headers.get("cache-control")).toMatch(/public.*s-maxage=600/);
  });
});
