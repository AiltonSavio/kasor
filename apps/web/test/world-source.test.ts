import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadWorldMarkets, readWorldResult, resetWorldSource } from "../src/server/worldSource";

const NOW = 1_796_600_000;
const HOUR = 3600;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const page = (events: unknown[]) => json({ data: events, pagination: { hasNext: false } });
const game = (id: string, league: string, a: string, b: string, closeIn: number) => ({
  eventId: id,
  category: "sports",
  tags: ["sports", league],
  metadata: { title: `${a} vs. ${b}`, slug: id },
  markets: [a, b].map((title, i) => ({
    provider: "polymarket",
    marketId: `${id}-${i}`,
    status: "open",
    title,
    openTime: NOW - HOUR,
    closeTime: NOW + closeIn,
    sportsMarketType: "moneyline",
    pricing: { buyYesPriceUsd: i === 0 ? 450_000 : 560_000, buyNoPriceUsd: 0 },
  })),
});

const sleeps: number[] = [];
/** The spacing's clock, in milliseconds: it moves only when the source sleeps, so a busy machine changes nothing. */
let clockMs = NOW * 1000;
const deps = (fetchFn: unknown, now = NOW) => ({
  fetch: fetchFn as typeof fetch,
  sleep: async (ms: number) => {
    sleeps.push(ms);
    clockMs += ms;
  },
  now: () => now,
  nowMs: () => clockMs,
});
beforeEach(() => {
  resetWorldSource();
  sleeps.length = 0;
  clockMs = NOW * 1000;
});

describe("the World preview's one source (ticket 171)", () => {
  it("reads Jupiter's events for NBA, NFL and crypto, spaced inside the keyless limit, and lists the picked markets", async () => {
    const urls: string[] = [];
    const fetchFn = vi.fn(async (url: string) => {
      urls.push(String(url));
      if (String(url).includes("subcategory=nba"))
        return page([game("n1", "nba", "Lakers", "Thunder", 5 * HOUR)]);
      if (String(url).includes("subcategory=nfl"))
        return page([game("f1", "nfl", "Bills", "Patriots", 9 * HOUR)]);
      return page([]);
    });
    const markets = await loadWorldMarkets(deps(fetchFn));
    expect(markets.map((m) => m.title)).toEqual([
      "Will the Lakers beat the Thunder?",
      "Will the Bills beat the Patriots?",
    ]);
    expect(urls.length).toBe(3);
    expect(urls.every((u) => u.startsWith("https://api.jup.ag/prediction/v1/events?"))).toBe(true);
    expect(sleeps).toEqual([2_500, 2_500]);
  });

  it("serves its last list for a minute without asking Jupiter again", async () => {
    const fetchFn = vi.fn(async () => page([game("n1", "nba", "Lakers", "Thunder", 5 * HOUR)]));
    await loadWorldMarkets(deps(fetchFn));
    const reads = fetchFn.mock.calls.length;
    await loadWorldMarkets(deps(fetchFn, NOW + 30));
    expect(fetchFn.mock.calls.length).toBe(reads);
  });

  it("keeps the last list when a later read fails", async () => {
    let fail = false;
    const fetchFn = vi.fn(async () => {
      if (fail) return json({}, 500);
      return page([game("n1", "nba", "Lakers", "Thunder", 5 * HOUR)]);
    });
    await loadWorldMarkets(deps(fetchFn));
    fail = true;
    const later = await loadWorldMarkets(deps(fetchFn, NOW + 600));
    await new Promise((r) => setTimeout(r, 20));
    expect(later).toHaveLength(1);
    expect(await loadWorldMarkets(deps(fetchFn, NOW + 700))).toHaveLength(1);
  });

  it("reads a market's result from Jupiter and remembers a result once it is known", async () => {
    const fetchFn = vi.fn(async () =>
      json({ status: "closed", result: "no", closeTime: NOW - 10, pricing: {} }),
    );
    expect(await readWorldResult("n1-0", deps(fetchFn))).toBe("no");
    await readWorldResult("n1-0", deps(fetchFn, NOW + 10_000));
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("answers null for a market with no result yet, and undefined for one it cannot read", async () => {
    const open = vi.fn(async () => json({ status: "open", result: null, closeTime: NOW + 10, pricing: {} }));
    expect(await readWorldResult("n1-0", deps(open))).toBeNull();
    resetWorldSource();
    const broken = vi.fn(async () => json({}, 503));
    expect(await readWorldResult("n1-0", deps(broken))).toBeUndefined();
  });
});
