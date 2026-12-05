import type { SharedObjects } from "./host";
import { createLimiter, type Limit, sharedLimiter } from "./limiter";

export class LimitBusy extends Error {
  constructor(readonly waitMs: number) {
    super(`the next slot is ${waitMs} ms away`);
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The same window counted once for every instance of the server (in the host's shared objects), so a budget towards
 * another service holds however many instances Cloudflare runs. Without shared objects it counts in this process; when
 * they cannot be reached it counts in this process too, unless `unreachable` is "refuse".
 */
export type WindowOptions = {
  objects?: () => Pick<SharedObjects, "limit"> | undefined;
  wait?: (ms: number) => Promise<void>;
  unreachable?: "count-here" | "refuse";
};

export function sharedWindow(name: string, limit: Limit, options: WindowOptions = {}) {
  const shared = sharedLimiter(name, limit, options.objects);
  const local = createLimiter(limit);
  const wait = options.wait ?? sleep;
  return {
    async acquire(maxWaitMs?: number): Promise<void> {
      for (;;) {
        const answer = await shared.hit("all").catch((error: unknown) => {
          if (options.unreachable === "refuse") throw error;
          return local.hit("all");
        });
        if (answer.ok) return;
        const waitMs = answer.retryAfterSecs * 1000;
        if (maxWaitMs !== undefined && waitMs > maxWaitMs) throw new LimitBusy(waitMs);
        await wait(waitMs);
      }
    },
  };
}
