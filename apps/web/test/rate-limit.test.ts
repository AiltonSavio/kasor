import { describe, expect, it } from "vitest";
import type { Limit, LimitResult } from "../src/server/limiter";
import { LimitBusy, sharedWindow, WindowLimiter } from "../src/server/rateLimit";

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
    await limiter.acquire();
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

describe("Collector Crypt's budget counted once for every instance (ticket 163)", () => {
  const limit = { max: 2, windowMs: 600_000 };
  const objects = (answers: LimitResult[]) => {
    const asked: string[] = [];
    return {
      asked,
      objects: () => ({
        limit: async (name: string, _limit: Limit) => {
          asked.push(name);
          return answers.shift() ?? { ok: true as const };
        },
      }),
    };
  };

  it("takes its slot from the shared count", async () => {
    const shared = objects([{ ok: true }]);
    await sharedWindow("cc-reads", limit, { objects: shared.objects }).acquire();
    expect(shared.asked).toEqual(["cc-reads:all"]);
  });

  it("says busy at once when the shared count frees a slot later than the visitor can wait", async () => {
    const shared = objects([{ ok: false, retryAfterSecs: 300 }]);
    const waits: number[] = [];
    const busy = sharedWindow("cc-reads", limit, {
      objects: shared.objects,
      wait: async (ms) => void waits.push(ms),
    }).acquire(8_000);
    await expect(busy).rejects.toEqual(new LimitBusy(300_000));
    expect(waits).toEqual([]);
  });

  it("waits for the slot and asks again when it may", async () => {
    const shared = objects([{ ok: false, retryAfterSecs: 2 }, { ok: true }]);
    const waits: number[] = [];
    await sharedWindow("cc-reads", limit, {
      objects: shared.objects,
      wait: async (ms) => void waits.push(ms),
    }).acquire();
    expect(waits).toEqual([2_000]);
    expect(shared.asked).toHaveLength(2);
  });

  it("counts in this process when the shared count cannot be reached, so a machine's cards are not refused for it", async () => {
    const budget = sharedWindow("cc-reads", limit, {
      objects: () => ({
        limit: async () => {
          throw new Error("Durable Object reset");
        },
      }),
    });
    await budget.acquire(0);
    await budget.acquire(0);
    await expect(budget.acquire(0)).rejects.toBeInstanceOf(LimitBusy);
  });

  it("without shared objects (one Node server) counts in this process", async () => {
    const budget = sharedWindow("cc-reads", limit, { objects: () => undefined });
    await budget.acquire(0);
    await budget.acquire(0);
    await expect(budget.acquire(0)).rejects.toBeInstanceOf(LimitBusy);
  });
});
