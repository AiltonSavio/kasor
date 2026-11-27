import { afterEach, describe, expect, it, vi } from "vitest";
import { CLOSE_SECS, countdown, LAST_SECS, startTicker, tickDelay } from "../src/lib/countdown";

const DAY = 86_400;
const at = (left: number, length = 30 * DAY) => ({
  endsAt: 1_000_000 + left,
  startsAt: 1_000_000 + left - length,
  now: 1_000_000,
});

describe("the countdown's four states", () => {
  it("plenty: more than three days left, in days and hours, steel", () => {
    const c = countdown({ ...at(29 * DAY + 23 * 3600 + 59), kind: "window" });
    expect(c).toMatchObject({ state: "plenty", time: "29d 23h", label: "left to sell back" });
    expect(c.left).toBeCloseTo((29 * DAY + 23 * 3600 + 59) / (30 * DAY));
  });

  it("close: three days or less, still days and hours, amber", () => {
    expect(countdown({ ...at(CLOSE_SECS), kind: "window" })).toMatchObject({ state: "close", time: "3d 0h" });
    expect(countdown({ ...at(CLOSE_SECS + 1), kind: "window" }).state).toBe("plenty");
    expect(countdown({ ...at(LAST_SECS), kind: "window" })).toMatchObject({ state: "close", time: "1d 0h" });
  });

  it("last day: under 24 hours, a live hh:mm:ss", () => {
    expect(countdown({ ...at(LAST_SECS - 1), kind: "window" })).toMatchObject({
      state: "last",
      time: "23:59:59",
    });
    expect(countdown({ ...at(5 * 3600 + 42 * 60 + 10), kind: "loan" })).toMatchObject({
      state: "last",
      time: "05:42:10",
      label: "left to repay",
    });
    expect(countdown({ ...at(1), kind: "window" }).time).toBe("00:00:01");
  });

  it("ended: the words for each kind, no label, an empty bar", () => {
    expect(countdown({ ...at(0), kind: "window" })).toMatchObject({
      state: "ended",
      time: "Window closed",
      label: "",
      left: 0,
    });
    expect(countdown({ ...at(-50), kind: "loan" })).toMatchObject({
      state: "ended",
      time: "Deadline passed",
      left: 0,
    });
  });

  it("the bar is the share of the time still left, 0 to 1, whatever the clock says", () => {
    expect(countdown({ ...at(15 * DAY), kind: "window" }).left).toBeCloseTo(0.5);
    expect(countdown({ endsAt: 200, startsAt: 100, now: 50, kind: "window" }).left).toBe(1);
    // a 15-minute devnet Loan with 5 minutes left
    expect(countdown({ ...at(300, 900), kind: "loan" }).left).toBeCloseTo(1 / 3);
  });

  it("without a start the bar is not drawn", () => {
    expect(countdown({ endsAt: 1000 + DAY * 5, now: 1000, kind: "window" }).left).toBeUndefined();
  });
});

describe("the clock ticks only as often as the figure can change", () => {
  afterEach(() => vi.useRealTimers());

  it("every second in the last day, on the second", () => {
    expect(tickDelay(5 * 3600, 1_000_250)).toBe(750);
  });

  it("once a minute before it, on the minute, and never past the last-day threshold", () => {
    expect(tickDelay(10 * DAY, 1_000_000)).toBe(60_000 - (1_000_000 % 60_000));
    // 30 s before the last day starts: wake when it starts
    expect(tickDelay(LAST_SECS + 30, 0)).toBe(30_000);
  });

  it("not at all once it has ended", () => {
    expect(tickDelay(0, 0)).toBeUndefined();
  });

  it("a ticker with a fake clock: one tick a second in the last day, then it stops at the end", () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000_000);
    const endsAtMs = 10_000_000 + 3_000;
    const ticks: number[] = [];
    const stop = startTicker(endsAtMs, () => ticks.push(Date.now()));
    vi.advanceTimersByTime(10_000);
    expect(ticks).toEqual([10_001_000, 10_002_000, 10_003_000]);
    stop();
  });

  it("stop cancels the next tick", () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const ticks: number[] = [];
    const stop = startTicker(5_000, () => ticks.push(Date.now()));
    vi.advanceTimersByTime(1_500);
    stop();
    vi.advanceTimersByTime(10_000);
    expect(ticks).toEqual([1_000]);
  });
});
