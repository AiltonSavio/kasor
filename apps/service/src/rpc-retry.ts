import {
  createDefaultRpcTransport,
  createSolanaRpcFromTransport,
  isSolanaError,
  type RpcTransport,
  SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR,
} from "@solana/kit";

export interface RateLimitRetryOptions {
  /** Retries after the first attempt; the error is thrown once they are used up. Default 5. */
  maxRetries?: number;
  /** First wait in milliseconds; it doubles with each retry. Default 500. */
  baseMs?: number;
  /** Longest wait in milliseconds, also the cap on a `Retry-After` the server asks for. Default 15000. */
  maxMs?: number;
  /** Replaceable for tests. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** A number in [0, 1) that spreads the waits; replaceable for tests. */
  random?: () => number;
  /** Called before each wait, for a log line. It is not an alert. */
  onRetry?: (info: { attempt: number; waitMs: number }) => void;
}

function sleepMs(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}

function rateLimitedWaitMs(error: unknown): number | undefined | null {
  if (!isSolanaError(error, SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR)) return null;
  if (error.context.statusCode !== 429) return null;
  const header = error.context.headers?.get?.("retry-after");
  const seconds = header ? Number(header) : Number.NaN;
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1_000 : undefined;
}

/**
 * Wraps an RPC transport so that an HTTP 429 is retried with a doubling, jittered wait (a `Retry-After` the server sends
 * is honoured, up to `maxMs`). Only 429 is retried here; every other error is thrown at once. A retried request is the
 * same bytes, so a retried `sendTransaction` cannot send a second transaction. After the last retry the 429 is thrown
 * like any other RPC error, so the caller sees one failure, not one per attempt.
 */
export function withRateLimitRetry<T extends RpcTransport>(
  transport: T,
  options: RateLimitRetryOptions = {},
): T {
  const maxRetries = options.maxRetries ?? 5;
  const baseMs = options.baseMs ?? 500;
  const maxMs = options.maxMs ?? 15_000;
  const sleep = options.sleep ?? sleepMs;
  const random = options.random ?? Math.random;
  const retrying = async (config: Parameters<RpcTransport>[0]) => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await transport(config);
      } catch (error) {
        const asked = rateLimitedWaitMs(error);
        if (asked === null || attempt >= maxRetries) throw error;
        const backoff = baseMs * 2 ** attempt * (0.8 + 0.4 * random());
        const waitMs = Math.min(maxMs, asked ?? backoff);
        options.onRetry?.({ attempt: attempt + 1, waitMs });
        await sleep(waitMs, config.signal);
      }
    }
  };
  return retrying as unknown as T;
}

/** The Bot's RPC client for `rpcUrl`: the default transport with 429 retries. */
export function createRetryingRpc(rpcUrl: string, options: RateLimitRetryOptions = {}) {
  return createSolanaRpcFromTransport(
    withRateLimitRetry(createDefaultRpcTransport({ url: rpcUrl }), options),
  );
}
