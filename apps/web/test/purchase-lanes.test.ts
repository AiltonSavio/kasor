// Ticket 61: each lane of the purchase service runs on its own timer, never overlaps itself, and says so when it stalls.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { every } from "@/server/purchases/runtime";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("a lane", () => {
  it("does not start a second pass while one is running, and resumes when it ends", async () => {
    const running = { timers: [] as ReturnType<typeof setInterval>[] };
    let passes = 0;
    let finish: () => void = () => undefined;
    every(
      running,
      "chain",
      1000,
      () => {
        passes++;
        return new Promise<void>((resolve) => {
          finish = resolve;
        });
      },
      () => undefined,
    );
    await vi.advanceTimersByTimeAsync(5000);
    expect(passes).toBe(1);
    finish();
    await vi.advanceTimersByTimeAsync(1000);
    expect(passes).toBe(2);
    for (const t of running.timers) clearInterval(t);
  });

  it("raises one alert when a pass is still running after 30 s, and keeps going after a pass that throws", async () => {
    const running = { timers: [] as ReturnType<typeof setInterval>[] };
    const alerts: string[] = [];
    let mode: "hang" | "throw" | "ok" = "hang";
    let passes = 0;
    let release: () => void = () => undefined;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    every(
      running,
      "open",
      1000,
      () => {
        passes++;
        if (mode === "throw") return Promise.reject(new Error("boom"));
        if (mode === "ok") return Promise.resolve();
        return new Promise<void>((resolve) => {
          release = resolve;
        });
      },
      (event, detail) => alerts.push(`${event}:${String(detail?.lane)}`),
    );
    await vi.advanceTimersByTimeAsync(90_000);
    expect(alerts).toEqual(["lane-late:open"]);
    mode = "throw";
    release();
    await vi.advanceTimersByTimeAsync(3000);
    mode = "ok";
    const before = passes;
    await vi.advanceTimersByTimeAsync(3000);
    expect(passes).toBeGreaterThan(before);
    quiet.mockRestore();
    for (const t of running.timers) clearInterval(t);
  });
});
