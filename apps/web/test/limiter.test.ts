import { describe, expect, it, vi } from "vitest";
import { createLimiter, limitMessage } from "../src/server/limiter";

describe("the limiter", () => {
  it("allows up to the maximum in a window, then refuses with a wait time", () => {
    let t = 0;
    const l = createLimiter({ windowMs: 60_000, max: 3, now: () => t });
    expect(l.hit("a").ok).toBe(true);
    t += 1000;
    expect(l.hit("a").ok).toBe(true);
    t += 1000;
    expect(l.hit("a").ok).toBe(true);
    t += 1000;
    expect(l.hit("a")).toEqual({ ok: false, retryAfterSecs: 57 });
  });
  it("reads the clock at every hit, so one made before a test sets the time follows that time", () => {
    const l = createLimiter({ windowMs: 60_000, max: 1 });
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(1_000_000);
      l.hit("a");
      vi.setSystemTime(1_030_000);
      expect(l.hit("a")).toEqual({ ok: false, retryAfterSecs: 30 });
    } finally {
      vi.useRealTimers();
    }
  });
  it("counts each key on its own", () => {
    const l = createLimiter({ windowMs: 60_000, max: 1, now: () => 0 });
    expect(l.hit("a").ok).toBe(true);
    expect(l.hit("b").ok).toBe(true);
    expect(l.hit("a").ok).toBe(false);
  });
  it("lets a key back in once its oldest hit leaves the window; refused hits do not count", () => {
    let t = 0;
    const l = createLimiter({ windowMs: 10_000, max: 2, now: () => t });
    l.hit("a");
    t += 5000;
    l.hit("a");
    expect(l.hit("a").ok).toBe(false);
    expect(l.hit("a").ok).toBe(false);
    t += 5001;
    expect(l.hit("a").ok).toBe(true);
    expect(l.hit("a").ok).toBe(false);
  });
  it("says the wait in plain words", () => {
    expect(limitMessage(30)).toBe("Too many requests. Please wait 30 seconds and try again.");
    expect(limitMessage(600)).toBe("Too many requests. Please wait 10 minutes and try again.");
  });
});
