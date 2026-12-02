import { describe, expect, it } from "vitest";
import { definiteCache } from "../src/server/definiteCache";

describe("a cache that keeps only definite answers", () => {
  it("keeps an answer for its time, then asks again", async () => {
    let now = 0;
    let reads = 0;
    const cache = definiteCache<string>(1_000, () => now);
    const read = async () => `answer ${++reads}`;
    expect(await cache.get("a", read)).toBe("answer 1");
    now = 999;
    expect(await cache.get("a", read)).toBe("answer 1");
    now = 1_000;
    expect(await cache.get("a", read)).toBe("answer 2");
  });

  it("never keeps a failed read: the next ask reads again, and the failure reaches the caller", async () => {
    let reads = 0;
    const cache = definiteCache<string>(60_000, () => 0);
    const flaky = async () => {
      if (++reads === 1) throw new Error("rpc down");
      return "table is sound";
    };
    await expect(cache.get("t", flaky)).rejects.toThrow("rpc down");
    expect(await cache.get("t", flaky)).toBe("table is sound");
    expect(await cache.get("t", flaky)).toBe("table is sound");
    expect(reads).toBe(2);
  });

  it("keeps a definite 'no' (a value the read returned) as firmly as a 'yes'", async () => {
    let reads = 0;
    const cache = definiteCache<boolean>(60_000, () => 0);
    const no = async () => {
      reads++;
      return false;
    };
    expect(await cache.get("x", no)).toBe(false);
    expect(await cache.get("x", no)).toBe(false);
    expect(reads).toBe(1);
  });

  it("keeps each key apart and forgets on clear", async () => {
    const cache = definiteCache<number>(60_000, () => 0);
    expect(await cache.get("a", async () => 1)).toBe(1);
    expect(await cache.get("b", async () => 2)).toBe(2);
    cache.clear();
    expect(await cache.get("a", async () => 3)).toBe(3);
  });

  it("drops expired answers once it holds many, so a stream of new keys cannot grow it without end", async () => {
    let now = 0;
    const cache = definiteCache<number>(1_000, () => now);
    for (let i = 0; i < 1_001; i++) await cache.get(`k${i}`, async () => i);
    expect(cache.size()).toBe(1_001);
    now = 1_000;
    await cache.get("fresh", async () => 0);
    expect(cache.size()).toBe(1);
  });
});
