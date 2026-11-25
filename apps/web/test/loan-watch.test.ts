import { describe, expect, it } from "vitest";
import { loanPollDelayMs, watchLoan } from "../src/lib/loanWatch";

/** A timer the test drives by hand. */
function fakeTimers() {
  const queue: { fn: () => void; ms: number }[] = [];
  return {
    setTimer: (fn: () => void, ms: number) => {
      const entry = { fn, ms };
      queue.push(entry);
      return entry;
    },
    clearTimer: (h: unknown) => {
      const i = queue.indexOf(h as (typeof queue)[number]);
      if (i >= 0) queue.splice(i, 1);
    },
    queue,
    async run() {
      const next = queue.shift();
      next?.fn();
      await new Promise((r) => setTimeout(r, 0));
    },
  };
}

describe("how often an open Loan is read again", () => {
  const deadline = 1_000_000n;
  it("often from half a minute before the Deadline to ten minutes after, and now and then otherwise", () => {
    expect(loanPollDelayMs(deadline, deadline - 31n)).toBe(10_000);
    expect(loanPollDelayMs(deadline, deadline - 30n)).toBe(1_500);
    expect(loanPollDelayMs(deadline, deadline)).toBe(1_500);
    expect(loanPollDelayMs(deadline, deadline + 600n)).toBe(1_500);
    expect(loanPollDelayMs(deadline, deadline + 601n)).toBe(10_000);
  });
});

describe("an open Loan screen notices that the Loan closed", () => {
  const open = { deadline: 1_000n };

  it("reports the closing once, as soon as the Loan is gone, and stops reading", async () => {
    const timers = fakeTimers();
    const reads = [open, open, null, open];
    let closed = 0;
    watchLoan({
      read: async () => reads.shift() ?? null,
      onClosed: () => closed++,
      deadline: 1_000n,
      nowSeconds: () => 1_000n,
      ...timers,
    });
    await timers.run();
    await timers.run();
    expect(closed).toBe(0);
    await timers.run();
    expect(closed).toBe(1);
    expect(timers.queue).toHaveLength(0);
    expect(reads).toHaveLength(1);
  });

  it("does not report the Loan closed after a read that failed, and tries again", async () => {
    const timers = fakeTimers();
    let n = 0;
    let closed = 0;
    watchLoan({
      read: async () => {
        n++;
        if (n === 1) throw new Error("rpc down");
        return open;
      },
      onClosed: () => closed++,
      deadline: 1_000n,
      nowSeconds: () => 1_000n,
      ...timers,
    });
    await timers.run();
    expect(closed).toBe(0);
    expect(timers.queue).toHaveLength(1);
  });

  it("stops when the screen closes", async () => {
    const timers = fakeTimers();
    let closed = 0;
    const stop = watchLoan({
      read: async () => null,
      onClosed: () => closed++,
      deadline: 1_000n,
      nowSeconds: () => 1_000n,
      ...timers,
    });
    stop();
    expect(timers.queue).toHaveLength(0);
    expect(closed).toBe(0);
  });
});
