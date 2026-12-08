import { afterEach, describe, expect, it, vi } from "vitest";
import { NETWORKS } from "../src/lib/config";
import { createCallLimiter, MAX_BATCH, MAX_BODY_BYTES, proxyRpc, RPC_METHODS } from "../src/server/rpcProxy";

const UPSTREAM = "https://mainnet.helius-rpc.example/?api-key=SECRET-KEY-123";
const call = (method = "getBalance", id: unknown = 1) => ({ jsonrpc: "2.0", id, method, params: [] });
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://app.test/api/rpc", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const answer = (
  body: unknown = { jsonrpc: "2.0", id: 1, result: { value: 5 } },
  status = 200,
  headers = {},
) => new Response(JSON.stringify(body), { status, headers });

function deps(upstreamFetch = vi.fn(async () => answer()), limit = createCallLimiter(1000)) {
  return { upstream: () => UPSTREAM, fetch: upstreamFetch as unknown as typeof fetch, limit };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("the RPC proxy forwards what the app calls", () => {
  it("sends the call's own bytes to the upstream and returns its answer", async () => {
    const upstreamFetch = vi.fn(async () => answer());
    const response = await proxyRpc(post(call()), deps(upstreamFetch));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ jsonrpc: "2.0", id: 1, result: { value: 5 } });
    expect(upstreamFetch).toHaveBeenCalledTimes(1);
    const [url, init] = upstreamFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(UPSTREAM);
    expect(init.body).toBe(JSON.stringify(call()));
  });

  it("forwards the DAS API's calls, which name their parameters in an object, and no other call so", async () => {
    const card = "3eoiZ9gED6v3BR9qczoZGRmk8t7TQdfbLeRysFJrmuHo";
    for (const [method, params] of [
      ["getAsset", { id: card }],
      ["getAssetProof", { id: card }],
      ["getAssetsByOwner", { ownerAddress: card, page: 1, limit: 1000 }],
    ] as const) {
      const upstreamFetch = vi.fn(async () => answer());
      const response = await proxyRpc(post({ jsonrpc: "2.0", id: 1, method, params }), deps(upstreamFetch));
      expect(response.status, method).toBe(200);
      expect(upstreamFetch, method).toHaveBeenCalledTimes(1);
    }
    const upstreamFetch = vi.fn(async () => answer());
    const named = { jsonrpc: "2.0", id: 1, method: "getBalance", params: { pubkey: card } };
    expect((await proxyRpc(post(named), deps(upstreamFetch))).status).toBe(403);
    expect(upstreamFetch).not.toHaveBeenCalled();
  });

  it("allows every method the app calls, sends included, and no other", () => {
    for (const method of [
      "sendTransaction",
      "simulateTransaction",
      "getSignatureStatuses",
      "getLatestBlockhash",
      "getGenesisHash",
      // The DAS API's reads of a compressed Card, its proof, and a wallet's Cards.
      "getAsset",
      "getAssetProof",
      "getAssetsByOwner",
    ])
      expect(RPC_METHODS.has(method), method).toBe(true);
    for (const method of [
      "requestAirdrop",
      "getClusterNodes",
      "getBlock",
      "getVoteAccounts",
      "toString",
      "searchAssets",
      "getAssetsByGroup",
    ])
      expect(RPC_METHODS.has(method), method).toBe(false);
  });

  it("refuses a method outside the list, and a batch holding one, before anything reaches the upstream", async () => {
    const upstreamFetch = vi.fn(async () => answer());
    expect((await proxyRpc(post(call("requestAirdrop")), deps(upstreamFetch))).status).toBe(403);
    expect((await proxyRpc(post([call(), call("getBlock")]), deps(upstreamFetch))).status).toBe(403);
    expect((await proxyRpc(post({ jsonrpc: "2.0", id: 1 }), deps(upstreamFetch))).status).toBe(403);
    expect((await proxyRpc(post("[1]"), deps(upstreamFetch))).status).toBe(403);
    expect(upstreamFetch).not.toHaveBeenCalled();
  });

  it("refuses what is not JSON, an empty batch and a batch over the cap", async () => {
    const upstreamFetch = vi.fn(async () => answer());
    expect((await proxyRpc(post("not json"), deps(upstreamFetch))).status).toBe(400);
    expect((await proxyRpc(post([]), deps(upstreamFetch))).status).toBe(400);
    const tooMany = Array.from({ length: MAX_BATCH + 1 }, (_, i) => call("getBalance", i));
    expect((await proxyRpc(post(tooMany), deps(upstreamFetch))).status).toBe(400);
    const fits = Array.from({ length: MAX_BATCH }, (_, i) => call("getBalance", i));
    expect((await proxyRpc(post(fits), deps(upstreamFetch))).status).toBe(200);
    expect(upstreamFetch).toHaveBeenCalledTimes(1);
  });

  it("refuses a body over the cap, whether it says its size or not", async () => {
    const upstreamFetch = vi.fn(async () => answer());
    const padded = { ...call(), params: ["x".repeat(MAX_BODY_BYTES)] };
    expect((await proxyRpc(post(padded), deps(upstreamFetch))).status).toBe(413);
    const streamed = new Request("http://app.test/api/rpc", {
      method: "POST",
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(JSON.stringify(padded)));
          controller.close();
        },
      }),
      duplex: "half",
    } as RequestInit);
    expect((await proxyRpc(streamed, deps(upstreamFetch))).status).toBe(413);
    expect(upstreamFetch).not.toHaveBeenCalled();
  });

  it("answers 503 when no upstream is set", async () => {
    const response = await proxyRpc(post(call()), { upstream: () => undefined });
    expect(response.status).toBe(503);
  });
});

describe("the RPC proxy limits each address", () => {
  it("counts every call of a batch and answers 429 with a Retry-After the client honours", async () => {
    const upstreamFetch = vi.fn(async () => answer());
    const limit = createCallLimiter(5);
    const mine = { "x-forwarded-for": "203.0.113.7, 10.0.0.1" };
    expect((await proxyRpc(post([call(), call(), call()], mine), deps(upstreamFetch, limit))).status).toBe(
      200,
    );
    expect((await proxyRpc(post([call(), call()], mine), deps(upstreamFetch, limit))).status).toBe(200);
    const refused = await proxyRpc(post(call(), mine), deps(upstreamFetch, limit));
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    const other = await proxyRpc(
      post(call(), { "x-forwarded-for": "198.51.100.9" }),
      deps(upstreamFetch, limit),
    );
    expect(other.status).toBe(200);
    expect(upstreamFetch).toHaveBeenCalledTimes(3);
  });
});

describe("the RPC proxy never shows the upstream", () => {
  it("returns and logs nothing of the URL when the upstream cannot be reached", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const upstreamFetch = vi.fn(async () => {
      throw new TypeError(`fetch failed: connect ECONNREFUSED ${UPSTREAM}`);
    });
    const response = await proxyRpc(post(call()), deps(upstreamFetch));
    const text = await response.text();
    expect(response.status).toBe(502);
    for (const out of [text, JSON.stringify(logged.mock.calls)]) {
      expect(out).not.toContain("SECRET-KEY-123");
      expect(out).not.toContain("helius");
    }
  });

  it("does not pass an upstream error body on, whatever it holds", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const upstreamFetch = vi.fn(async () => answer({ error: `bad key ${UPSTREAM}` }, 401));
    const response = await proxyRpc(post(call()), deps(upstreamFetch));
    const text = await response.text();
    expect(response.status).toBe(502);
    expect(text).not.toContain("SECRET-KEY-123");
  });

  it("passes the upstream's 429 on with its Retry-After, so the client's retries apply", async () => {
    const upstreamFetch = vi.fn(async () => answer({ error: "slow down" }, 429, { "retry-after": "2" }));
    const response = await proxyRpc(post(call()), deps(upstreamFetch));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("2");
  });
});

describe("where the browser and the server read the chain", () => {
  async function configWith(env: Record<string, string | undefined>, browser: boolean) {
    vi.resetModules();
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
    if (browser) vi.stubGlobal("window", {});
    return import("../src/lib/config");
  }
  const clear = {
    NEXT_PUBLIC_RPC_URL: undefined,
    ATTESTOR_RPC_URL: undefined,
    NEXT_PUBLIC_NETWORK: undefined,
  };

  it("sends the browser through /api/rpc when the build had an upstream, and to the public endpoint when not", async () => {
    expect((await configWith({ ...clear, NEXT_PUBLIC_RPC_PROXY: "1" }, true)).RPC_URL).toBe("/api/rpc");
    expect((await configWith({ ...clear, NEXT_PUBLIC_RPC_PROXY: "" }, true)).RPC_URL).toBe(
      NETWORKS.devnet.rpc,
    );
  });

  it("gives the server the upstream, and the browser never that value", async () => {
    const env = { ...clear, NEXT_PUBLIC_RPC_PROXY: "1", RPC_UPSTREAM_URL: UPSTREAM };
    expect((await configWith(env, false)).RPC_URL).toBe(UPSTREAM);
    expect((await configWith(env, true)).RPC_URL).toBe("/api/rpc");
  });

  it("gives the Attestor its own RPC, else the upstream, else the public endpoint", async () => {
    const own = "https://attestor.example";
    expect(
      (
        await configWith({ ...clear, ATTESTOR_RPC_URL: own, RPC_UPSTREAM_URL: UPSTREAM }, false)
      ).serverRpcUrl(),
    ).toBe(own);
    expect((await configWith({ ...clear, RPC_UPSTREAM_URL: UPSTREAM }, false)).serverRpcUrl()).toBe(UPSTREAM);
    expect((await configWith({ ...clear, RPC_UPSTREAM_URL: undefined }, false)).serverRpcUrl()).toBe(
      NETWORKS.devnet.rpc,
    );
  });
});

describe("the retry helper the browser imports", () => {
  it("imports only @solana/kit, so no service or node-only code reaches a client chunk", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync(new URL("../../service/src/rpc-retry.ts", import.meta.url), "utf8");
    const imports = [...source.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
    expect(imports).toEqual(["@solana/kit"]);
  });
});
