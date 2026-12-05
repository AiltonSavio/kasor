import { afterEach, describe, expect, it } from "vitest";
import { cachePages, sharedPages } from "../src/server/sharedPages";

/** Cloudflare's cache as the Worker sees it: a response kept per URL, with the headers it was put with. */
function fakeCache() {
  const kept = new Map<string, Response>();
  return {
    kept,
    match: async (url: RequestInfo | URL) => kept.get(String(url))?.clone(),
    put: async (url: RequestInfo | URL, res: Response) => void kept.set(String(url), res),
  } as Pick<Cache, "match" | "put"> & { kept: Map<string, Response> };
}

const entry = {
  at: 1_000,
  page: {
    items: [{ address: "a", name: "A", image: undefined, insuredValue: 5, tier: "epic" }],
    nextCursor: "n2",
  },
};

describe("pages kept in Cloudflare's cache (ticket 163)", () => {
  it("gives back the page it was given, with its time and cursor", async () => {
    const store = cachePages(fakeCache());
    await store.put("cards|onepiece_50|", entry);
    expect(await store.get("cards|onepiece_50|")).toEqual({
      at: 1_000,
      page: { items: [{ address: "a", name: "A", insuredValue: 5, tier: "epic" }], nextCursor: "n2" },
    });
  });

  it("keeps a page six hours, as long as an old copy may be served", async () => {
    const cache = fakeCache();
    await cachePages(cache).put("cards|onepiece_50|", entry);
    const [res] = [...cache.kept.values()];
    expect(res?.headers.get("cache-control")).toBe("max-age=21600");
  });

  it("keeps a machine's cards, its pulls and each cursor apart, and knows nothing it was not given", async () => {
    const store = cachePages(fakeCache());
    await store.put("cards|onepiece_50|", entry);
    expect(await store.get("pulls|onepiece_50|")).toBeUndefined();
    expect(await store.get("cards|onepiece_50|n2")).toBeUndefined();
    expect(await store.get("cards|onepiece_5|")).toBeUndefined();
  });
});

describe("which store a server uses", () => {
  const before = (globalThis as { caches?: unknown }).caches;
  afterEach(() => {
    (globalThis as { caches?: unknown }).caches = before;
  });

  it("a Node server has none and keeps its pages in memory", () => {
    (globalThis as { caches?: unknown }).caches = undefined;
    expect(sharedPages()).toBeUndefined();
  });

  it("a Worker uses its location's cache", async () => {
    const cache = fakeCache();
    (globalThis as { caches?: unknown }).caches = { default: cache };
    await sharedPages()?.put("pulls|x|", entry);
    expect(cache.kept.size).toBe(1);
  });
});
