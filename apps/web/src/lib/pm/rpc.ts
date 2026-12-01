import type { Rpc } from "./sources";

/** The public endpoints allow a few calls a second. */
const GAP_MS = 350;
const ATTEMPTS = 30;
const BACKOFF_MS = 2000;
const BACKOFF_CAP_MS = 15_000;

type Clock = { fetch: typeof fetch; sleep: (ms: number) => Promise<void>; now: () => number };
const real: Clock = { fetch, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), now: Date.now };

/**
 * A Solana JSON-RPC call for reading pack activity. Every call, from however many callers, starts at least 350 ms after the
 * previous one; a rate limit or server fault is retried up to 30 times with a growing wait (2 s, 4 s ... 15 s).
 */
export function pacedRpc(url: string, clock: Clock = real): Rpc {
  let last = Number.NEGATIVE_INFINITY;
  return async (method, params) => {
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const wait = Math.max(0, last + GAP_MS - clock.now());
      last = clock.now() + wait;
      await clock.sleep(wait);
      const res = await clock.fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      if (res.ok) {
        const body = (await res.json()) as { result?: unknown; error?: { message: string } };
        if (body.error) throw new Error(`${method}: ${body.error.message}`);
        return body.result;
      }
      if (res.status !== 429 && res.status < 500) throw new Error(`${method}: HTTP ${res.status}`);
      await clock.sleep(Math.min(BACKOFF_CAP_MS, BACKOFF_MS * (attempt + 1)));
    }
    throw new Error(`${method}: the data RPC kept refusing. Set PM_DATA_RPC_URL to a dedicated endpoint.`);
  };
}
