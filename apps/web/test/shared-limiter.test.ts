import { describe, expect, it } from "vitest";
import { hitStored, type LimitStorage, sharedLimiter } from "../src/server/limiter";

function storage() {
  const kept = new Map<string, unknown>();
  let alarm: number | undefined;
  const s: LimitStorage = {
    get: async <T>(key: string) => kept.get(key) as T | undefined,
    put: async (key, value) => void kept.set(key, structuredClone(value)),
    setAlarm: async (at) => {
      alarm = at;
    },
  };
  return { s, kept, alarm: () => alarm };
}

describe("a limit kept in storage", () => {
  it("holds across instances: each hit reads what the last one wrote", async () => {
    const { s } = storage();
    const limit = { windowMs: 60_000, max: 3 };
    expect(await hitStored(s, 0, limit)).toEqual({ ok: true });
    expect(await hitStored(s, 1000, limit)).toEqual({ ok: true });
    expect(await hitStored(s, 2000, limit)).toEqual({ ok: true });
    expect(await hitStored(s, 3000, limit)).toEqual({ ok: false, retryAfterSecs: 57 });
    expect(await hitStored(s, 60_001, limit)).toEqual({ ok: true });
  });

  it("asks to be cleared once its window has passed with no hit", async () => {
    const { s, alarm } = storage();
    await hitStored(s, 5000, { windowMs: 60_000, max: 3 });
    expect(alarm()).toBe(65_000);
  });

  it("a refused hit writes nothing", async () => {
    const { s, kept } = storage();
    const limit = { windowMs: 60_000, max: 1 };
    await hitStored(s, 0, limit);
    const before = structuredClone([...kept]);
    await hitStored(s, 10, limit);
    expect([...kept]).toEqual(before);
  });
});

describe("a shared limiter", () => {
  it("counts in the host's objects, one per limiter and key", async () => {
    const asked: string[] = [];
    const objects = {
      limit: async (name: string, limit: { windowMs: number; max: number }) => {
        asked.push(`${name} ${limit.max}/${limit.windowMs}`);
        return { ok: false as const, retryAfterSecs: 9 };
      },
    };
    const limiter = sharedLimiter("attest-ip", { windowMs: 60_000, max: 20 }, () => objects);
    expect(await limiter.hit("203.0.113.7")).toEqual({ ok: false, retryAfterSecs: 9 });
    expect(asked).toEqual(["attest-ip:203.0.113.7 20/60000"]);
  });

  it("counts in memory on a host with no shared objects", async () => {
    const limiter = sharedLimiter("attest-ip", { windowMs: 60_000, max: 1 }, () => undefined);
    expect((await limiter.hit("a")).ok).toBe(true);
    expect((await limiter.hit("a")).ok).toBe(false);
    expect((await limiter.hit("b")).ok).toBe(true);
  });
});
