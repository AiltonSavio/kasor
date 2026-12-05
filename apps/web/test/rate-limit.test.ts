import { describe, expect, it } from "vitest";
import { hitStored, type Limit, type LimitResult } from "../src/server/limiter";
import { PROBES_PER_HOUR, probeBudget } from "../src/server/packCards";
import { LimitBusy, sharedWindow } from "../src/server/rateLimit";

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

describe("the probe budget counted once for every instance (ticket 166)", () => {
  /** The `RATE_LIMIT` object's own rule (`hitStored`) over one store per name, as every instance of the Worker sees it. */
  const oneCount = (now: () => number) => {
    const stores = new Map<string, Map<string, unknown>>();
    return () => ({
      limit: async (name: string, limit: Limit) => {
        const kept = stores.get(name) ?? new Map<string, unknown>();
        stores.set(name, kept);
        return hitStored(
          {
            get: async <T>(key: string) => kept.get(key) as T | undefined,
            put: async (key, value) => void kept.set(key, value),
            setAlarm: async () => undefined,
          },
          now(),
          limit,
        );
      },
    });
  };

  it("makes a fourth probe in an hour wait, however many instances ask", async () => {
    let t = 0;
    const objects = oneCount(() => t);
    const waits: number[] = [];
    const wait = async (ms: number) => {
      waits.push(ms);
      t += ms;
    };
    const instances = Array.from({ length: 4 }, () => probeBudget({ objects, wait }));
    for (const [i, instance] of instances.entries()) {
      t = i * 60_000;
      await instance.acquire();
    }
    expect(PROBES_PER_HOUR).toBe(3);
    expect(waits).toEqual([3_600_000 - 3 * 60_000]);
  });

  it("refuses a probe when the shared count cannot be reached, rather than give each instance three more", async () => {
    const budget = probeBudget({
      objects: () => ({
        limit: async () => {
          throw new Error("Durable Object reset");
        },
      }),
    });
    await expect(budget.acquire(0)).rejects.toThrow("Durable Object reset");
  });

  it("counts in this process on one Node server", async () => {
    const budget = probeBudget({ objects: () => undefined });
    for (let i = 0; i < 3; i++) await budget.acquire(0);
    await expect(budget.acquire(0)).rejects.toBeInstanceOf(LimitBusy);
  });
});
