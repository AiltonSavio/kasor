/**
 * A rolling window of requests: at most `max` in any `windowMs`. Collector Crypt allows about 50 requests in ten minutes
 * to a client; a burst up to the limit goes through at once and the next one waits for the oldest to leave the window.
 */
export class LimitBusy extends Error {
  constructor(readonly waitMs: number) {
    super(`the next slot is ${waitMs} ms away`);
  }
}

export class WindowLimiter {
  private readonly times: number[] = [];

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
    private readonly wait: (ms: number) => Promise<void> = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms)),
  ) {}

  async acquire(maxWaitMs?: number): Promise<void> {
    for (;;) {
      const t = this.now();
      while (this.times.length > 0 && (this.times[0] ?? 0) <= t - this.windowMs) this.times.shift();
      if (this.times.length < this.max) {
        this.times.push(t);
        return;
      }
      const waitMs = (this.times[0] ?? t) + this.windowMs - t;
      if (maxWaitMs !== undefined && waitMs > maxWaitMs) throw new LimitBusy(waitMs);
      await this.wait(waitMs);
    }
  }
}
