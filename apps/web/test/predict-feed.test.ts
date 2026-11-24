import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { selectChoices } from "../src/lib/predict/markets";
import { loadFeed, resetFeedCache } from "../src/server/predictFeed";
import { real } from "./helpers/predict-fixtures";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const page = (events: unknown[]) => json({ data: events, pagination: { hasNext: false } });
const sports = real.events.filter((e) => e.category === "sports");
const crypto = real.events.filter((e) => e.category === "crypto");

beforeEach(() => resetFeedCache());

describe("the list of events the app serves", () => {
  it("asks for sports and crypto events in turn, two seconds apart, and merges them without repeats", async () => {
    const urls: string[] = [];
    const sleeps: number[] = [];
    const fetchFn = vi.fn(async (url: string) => {
      urls.push(String(url));
      return String(url).includes("category=sports") ? page(sports) : page(crypto);
    });
    const feed = await loadFeed({
      fetch: fetchFn as never,
      sleep: async (ms) => void sleeps.push(ms),
      now: () => 1_000,
    });
    expect(urls.length).toBeGreaterThanOrEqual(3);
    expect(urls.every((u) => u.startsWith("https://api.jup.ag/prediction/v1/events?"))).toBe(true);
    expect(sleeps.every((ms) => ms >= 2_000)).toBe(true);
    const ids = feed.events.map((e) => e.eventId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(feed.fetchedAt).toBe(1_000);
  });

  it("keeps only what the list needs: winner markets of a game, open priced markets of a price event", async () => {
    const fetchFn = vi.fn(async (url: string) =>
      String(url).includes("category=sports") ? page(sports) : page([]),
    );
    const feed = await loadFeed({ fetch: fetchFn as never, sleep: async () => {}, now: () => 1 });
    for (const e of feed.events) {
      expect(e.markets.length).toBeLessThanOrEqual(16);
      for (const m of e.markets) expect(m.sportsMarketType).toBe("moneyline");
    }
  });

  it("serves a list that selects the same choices as the raw listing", async () => {
    const fetchFn = vi.fn(async (url: string) =>
      String(url).includes("category=sports") ? page(sports) : page(crypto),
    );
    const feed = await loadFeed({ fetch: fetchFn as never, sleep: async () => {}, now: () => 1 });
    const now = BigInt(Math.floor(real.now));
    const input = { now, deadline: now + 64n * 3600n };
    expect(selectChoices(feed.events, input).map((c) => c.eventId)).toEqual(
      selectChoices(real.events, input).map((c) => c.eventId),
    );
  });

  it("is cached for a minute, so many Players cost the API one set of requests", async () => {
    const fetchFn = vi.fn(async () => page([]));
    let t = 1_000;
    const deps = { fetch: fetchFn as never, sleep: async () => {}, now: () => t };
    await loadFeed(deps);
    const calls = fetchFn.mock.calls.length;
    t = 1_059;
    await loadFeed(deps);
    expect(fetchFn.mock.calls.length).toBe(calls);
    t = 1_061;
    await loadFeed(deps);
    expect(fetchFn.mock.calls.length).toBe(calls * 2);
  });

  it("answers two calls at the same time with one set of requests", async () => {
    const fetchFn = vi.fn(async () => page([]));
    const deps = { fetch: fetchFn as never, sleep: async () => {}, now: () => 5 };
    await Promise.all([loadFeed(deps), loadFeed(deps)]);
    expect(fetchFn.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it("serves what it could read when one request fails, and fails when none succeeds", async () => {
    let n = 0;
    const some = vi.fn(async () => (n++ === 0 ? json({}, 500) : page(sports)));
    const feed = await loadFeed({ fetch: some as never, sleep: async () => {}, now: () => 1 });
    expect(feed.events.length).toBeGreaterThan(0);
    resetFeedCache();
    const none = vi.fn(async () => json({}, 500));
    await expect(loadFeed({ fetch: none as never, sleep: async () => {}, now: () => 1 })).rejects.toThrow();
  });

  it("carries each event's tags and slug through, so a short series is still recognised after the feed has slimmed it", async () => {
    const updown = JSON.parse(
      readFileSync(new URL("./fixtures/predict-updown-event.json", import.meta.url), "utf8"),
    );
    const fetchFn = vi.fn(async () => page(updown));
    const feed = await loadFeed({ fetch: fetchFn as never, sleep: async () => {}, now: () => 1 });
    expect(feed.events[0].tags).toEqual(["crypto", "5m"]);
    expect(feed.events[0].metadata.slug).toMatch(/updown-5m/);
    const open = BigInt(updown[0].markets[0].openTime);
    expect(selectChoices(feed.events, { now: open + 100n, deadline: open + 64n * 3600n, gap: 120n })).toEqual(
      [],
    );
  });
});
