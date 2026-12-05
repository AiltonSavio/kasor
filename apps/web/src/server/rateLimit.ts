import type { SharedObjects } from "./host";
import { createLimiter, type Limit, sharedLimiter } from "./limiter";

/**
 * A rolling window of requests: at most `max` in any `windowMs`. A burst up to the limit goes through at once and the
 * next one waits for the oldest to leave the window.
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

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The same window counted once for every instance of the server (in the host's shared objects), so a budget towards
 * another service holds however many instances Cloudflare runs. Without shared objects, or when they cannot be
 * reached, it counts in this process.
 */
export function sharedWindow(
  name: string,
  limit: Limit,
  options: {
    objects?: () => Pick<SharedObjects, "limit"> | undefined;
    wait?: (ms: number) => Promise<void>;
  } = {},
) {
  const shared = sharedLimiter(name, limit, options.objects);
  const local = createLimiter(limit);
  const wait = options.wait ?? sleep;
  return {
    async acquire(maxWaitMs?: number): Promise<void> {
      for (;;) {
        const answer = await shared.hit("all").catch(() => local.hit("all"));
        if (answer.ok) return;
        const waitMs = answer.retryAfterSecs * 1000;
        if (maxWaitMs !== undefined && waitMs > maxWaitMs) throw new LimitBusy(waitMs);
        await wait(waitMs);
      }
    },
  };
}
