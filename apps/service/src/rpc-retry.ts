import {
  createDefaultRpcTransport,
  createSolanaRpcFromTransport,
  isSolanaError,
  type RpcTransport,
  SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR,
} from "@solana/kit";

export interface RateLimitRetryOptions {
  maxRetries?: number;
  baseMs?: number;
  maxMs?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  random?: () => number;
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

export function createRetryingRpc(rpcUrl: string, options: RateLimitRetryOptions = {}) {
  return createSolanaRpcFromTransport(
    withRateLimitRetry(createDefaultRpcTransport({ url: rpcUrl }), options),
  );
}
