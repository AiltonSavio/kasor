import { SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, SolanaError } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { withRateLimitRetry } from "../src/rpc-retry";

const httpError = (statusCode: number, headers: Record<string, string> = {}) =>
  new SolanaError(SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, {
    headers: new Headers(headers),
    message: `HTTP error (${statusCode})`,
    statusCode,
  });

function scripted(outcomes: (unknown | Error)[]) {
  const calls: number[] = [];
  const transport = (async () => {
    calls.push(calls.length);
    const next = outcomes[calls.length - 1];
    if (next instanceof Error) throw next;
    return next;
  }) as never;
  return { transport, calls };
}

function setup(outcomes: (unknown | Error)[], options: Parameters<typeof withRateLimitRetry>[1] = {}) {
  const { transport, calls } = scripted(outcomes);
  const waits: number[] = [];
  const retries: number[] = [];
  const wrapped = withRateLimitRetry(transport, {
    random: () => 0.5,
    sleep: async (ms) => {
      waits.push(ms);
    },
    onRetry: ({ attempt }) => retries.push(attempt),
    ...options,
  }) as unknown as (config: { payload: unknown }) => Promise<unknown>;
  return { wrapped, calls, waits, retries };
}

describe("retrying an RPC endpoint that answers 429", () => {
  it("returns the answer of a request that works at once, without waiting", async () => {
    const t = setup(["ok"]);
    await expect(t.wrapped({ payload: 1 })).resolves.toBe("ok");
    expect(t.waits).toEqual([]);
  });

  it("waits with a doubling backoff and returns the first answer that is not a 429", async () => {
    const t = setup([httpError(429), httpError(429), httpError(429), "ok"]);
    await expect(t.wrapped({ payload: 1 })).resolves.toBe("ok");
    expect(t.calls).toHaveLength(4);
    expect(t.waits).toEqual([500, 1_000, 2_000]);
    expect(t.retries).toEqual([1, 2, 3]);
  });

  it("honours Retry-After, capped at the longest wait", async () => {
    const t = setup([httpError(429, { "retry-after": "2" }), httpError(429, { "retry-after": "600" }), "ok"]);
    await t.wrapped({ payload: 1 });
    expect(t.waits).toEqual([2_000, 15_000]);
  });

  it("throws the 429 itself after the retries are used up, once", async () => {
    const t = setup(
      Array.from({ length: 10 }, () => httpError(429)),
      { maxRetries: 2 },
    );
    await expect(t.wrapped({ payload: 1 })).rejects.toMatchObject({ context: { statusCode: 429 } });
    expect(t.calls).toHaveLength(3);
    expect(t.waits).toHaveLength(2);
  });

  it("does not retry other HTTP errors or other failures", async () => {
    const server = setup([httpError(500), "never"]);
    await expect(server.wrapped({ payload: 1 })).rejects.toMatchObject({ context: { statusCode: 500 } });
    expect(server.calls).toHaveLength(1);
    const network = setup([new TypeError("fetch failed"), "never"]);
    await expect(network.wrapped({ payload: 1 })).rejects.toThrow("fetch failed");
    expect(network.waits).toEqual([]);
  });
});
