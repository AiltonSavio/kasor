import { createLimiter, type LimitResult } from "./limiter";

/**
 * The browser's JSON-RPC calls, forwarded to `RPC_UPSTREAM_URL` (a provider URL that carries an API key) so the key never
 * leaves the server. Only what the app calls goes through; nothing here logs or returns the upstream URL.
 */
export const RPC_METHODS: ReadonlySet<string> = new Set([
  "getAccountInfo",
  "getBalance",
  "getBlockHeight",
  "getGenesisHash",
  "getLatestBlockhash",
  "getMultipleAccounts",
  "getProgramAccounts",
  "getSignatureStatuses",
  "getSignaturesForAddress",
  "getTokenAccountBalance",
  "getTokenAccountsByOwner",
  "getTokenLargestAccounts",
  "getTransaction",
  "sendTransaction",
  "simulateTransaction",
]);

/** The largest request body, in bytes. A signed transaction is under 1.7 KB as base64; a 100-account read is about 5 KB. */
export const MAX_BODY_BYTES = 32 * 1024;
/** The most calls in one batch. The app sends one at a time; a few leave room for a client that batches. */
export const MAX_BATCH = 8;
/** Calls per minute from one address. A confirmation polls once a second and a screen reads a handful of accounts. */
export const CALLS_PER_MINUTE = 240;
const UPSTREAM_TIMEOUT_MS = 20_000;

const reply = (status: number, error: string, headers: Record<string, string> = {}) =>
  Response.json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: error } }, { status, headers });

function callProblem(call: unknown): string | undefined {
  if (!call || typeof call !== "object" || Array.isArray(call)) return "Not a JSON-RPC call.";
  const { method, id, params } = call as { method?: unknown; id?: unknown; params?: unknown };
  if (typeof method !== "string" || !RPC_METHODS.has(method)) return "That RPC method is not available.";
  if (id !== undefined && id !== null && typeof id !== "string" && typeof id !== "number")
    return "Not a JSON-RPC call.";
  if (params !== undefined && !Array.isArray(params)) return "Not a JSON-RPC call.";
  return undefined;
}

async function readCapped(request: Request): Promise<string | undefined> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return undefined;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

export type RpcProxyDeps = {
  upstream: () => string | undefined;
  fetch?: typeof fetch;
  limit?: (key: string, calls: number) => LimitResult;
};

/** One limiter per process: each server instance counts for itself, like the Attestor's. */
export function createCallLimiter(max = CALLS_PER_MINUTE, now?: () => number) {
  const limiter = createLimiter({ windowMs: 60_000, max, now });
  return (key: string, calls: number): LimitResult => {
    for (let i = 0; i < calls; i++) {
      const result = limiter.hit(key);
      if (!result.ok) return result;
    }
    return { ok: true };
  };
}

export function clientAddress(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return request.headers.get("x-real-ip") || forwarded || "unknown";
}

export async function proxyRpc(request: Request, deps: RpcProxyDeps): Promise<Response> {
  const upstream = deps.upstream();
  if (!upstream) return reply(503, "The RPC proxy is not set up.");

  const text = await readCapped(request);
  if (text === undefined) return reply(413, "That request is too large.");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return reply(400, "Not JSON.");
  }
  const calls = Array.isArray(body) ? body : [body];
  if (calls.length === 0 || calls.length > MAX_BATCH) return reply(400, "Too many calls in one request.");
  for (const call of calls) {
    const problem = callProblem(call);
    if (problem) return reply(403, problem);
  }

  const allowed = (deps.limit ?? defaultLimit)(clientAddress(request), calls.length);
  if (!allowed.ok)
    return reply(429, "Too many requests. Try again in a moment.", {
      "retry-after": String(allowed.retryAfterSecs),
    });

  let response: Response;
  try {
    response = await (deps.fetch ?? fetch)(upstream, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: text,
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    // The error's own text can name the upstream host, so only the fact is logged.
    console.error("rpc-proxy: upstream unreachable");
    return reply(502, "The Solana network could not be reached.");
  }
  if (response.status === 429) {
    const wait = Number(response.headers.get("retry-after"));
    return reply(
      429,
      "The Solana network is busy.",
      Number.isFinite(wait) && wait >= 0 ? { "retry-after": String(Math.min(60, Math.ceil(wait))) } : {},
    );
  }
  if (!response.ok) {
    console.error(`rpc-proxy: upstream answered ${response.status}`);
    return reply(502, "The Solana network could not be reached.");
  }
  return new Response(response.body, {
    status: 200,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

const defaultLimit = createCallLimiter();
