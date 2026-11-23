import { describe, expect, it } from "vitest";
import { WindowLimiter } from "../src/server/rateLimit";

describe("the request window towards Collector Crypt", () => {
  it("lets a burst through up to the limit without waiting", async () => {
    const t = 0;
    const waits: number[] = [];
    const limiter = new WindowLimiter(
      3,
      10_000,
      () => t,
      async (ms) => void waits.push(ms),
    );
    for (let i = 0; i < 3; i++) await limiter.acquire();
    expect(waits).toEqual([]);
  });
  it("makes the next request wait until the oldest leaves the window", async () => {
    let t = 0;
    const waits: number[] = [];
    const limiter = new WindowLimiter(
      3,
      10_000,
      () => t,
      async (ms) => {
        waits.push(ms);
        t += ms;
      },
    );
    await limiter.acquire();
    t = 1_000;
    await limiter.acquire();
    t = 2_000;
    await limiter.acquire();
    t = 3_000;
    await limiter.acquire(); // the 4th: the first (at 0) leaves at 10_000
    expect(waits).toEqual([7_000]);
  });
  it("never has more than the limit inside any window", async () => {
    let t = 0;
    const times: number[] = [];
    const limiter = new WindowLimiter(
      5,
      1_000,
      () => t,
      async (ms) => {
        t += ms;
      },
    );
    for (let i = 0; i < 23; i++) {
      await limiter.acquire();
      times.push(t);
    }
    for (const start of times)
      expect(times.filter((x) => x >= start && x < start + 1_000).length).toBeLessThanOrEqual(5);
  });
});
