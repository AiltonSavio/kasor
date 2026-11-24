import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { AttestDeps } from "../src/attestor";
import { createAttestorServer, type ServerOptions } from "../src/http";
import { recordingLogger } from "../src/log";
import {
  CARD,
  fakeCc,
  fakeChain,
  NOW,
  OPEN_GATES,
  REAL_PRICE,
  REAL_QUOTE,
  REAL_WINDOW_END,
  USDC,
  world,
} from "./support";

const servers: ReturnType<typeof createAttestorServer>[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((resolve) => s.close(resolve))));
});

async function start(configure: Parameters<typeof world>[0] = {}, options: ServerOptions = {}) {
  const w = await world(configure);
  const deps: AttestDeps = {
    attestor: w.attestor,
    chain: fakeChain(w.state),
    cc: fakeCc({ kind: "window", windowEnd: REAL_WINDOW_END, price: REAL_PRICE }),
    now: () => NOW,
    ...OPEN_GATES,
  };
  const logger = recordingLogger();
  const server = createAttestorServer(deps, logger, options);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const body = {
    card: CARD,
    player: w.player.address,
    principal: (20n * USDC).toString(),
    termsVersion: 3,
    maxFee: "200000",
    minDeadline: (NOW + 900n).toString(),
    quote: REAL_QUOTE,
  };
  return { base, body, logger, w };
}

const post = (base: string, body: unknown, path = "/attest") =>
  fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("POST /attest", () => {
  it("returns the partly signed transaction and what the Player is about to sign", async () => {
    const t = await start();
    const response = await post(t.base, t.body);
    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json.ok).toBe(true);
    expect(typeof json.transaction).toBe("string");
    expect(json.draw).toMatchObject({
      principal: "20000000",
      fee: "200000",
      windowEnd: REAL_WINDOW_END.toString(),
      card: CARD,
    });
    expect(json.lastValidBlockHeight).toBe("1000");
  });

  it("answers a refusal with 422 and its reason", async () => {
    const t = await start({ config: { paused: true } });
    const response = await post(t.base, t.body);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ ok: false, kind: "refused", reason: "paused" });
  });

  it("answers 503 when Collector Crypt cannot be reached, 400 for unreadable JSON, 404 and 405 elsewhere", async () => {
    const t = await start();
    const deps = {
      attestor: t.w.attestor,
      chain: fakeChain(t.w.state),
      cc: fakeCc({ kind: "unreachable", detail: "x" }),
      now: () => NOW,
      ...OPEN_GATES,
    };
    const server = createAttestorServer(deps, recordingLogger());
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    expect((await post(base, t.body)).status).toBe(503);
    expect((await post(t.base, "{not json")).status).toBe(400);
    expect((await post(t.base, t.body, "/nope")).status).toBe(404);
    expect((await fetch(`${t.base}/attest`)).status).toBe(405);
  });

  it("refuses a body over 64 KiB", async () => {
    const t = await start();
    const response = await post(t.base, JSON.stringify({ ...t.body, junk: "x".repeat(70_000) }));
    expect(response.status).toBe(413);
  });

  it("answers 500 without leaking the error, and logs it", async () => {
    const t = await start();
    const broken = {
      ...t.w,
      cc: {
        buybackWindow: async () => Promise.reject(new Error("secret internal detail")),
        requestQuote: async () => Promise.reject(new Error("x")),
      },
    };
    const deps = {
      attestor: t.w.attestor,
      chain: fakeChain(t.w.state),
      cc: broken.cc,
      now: () => NOW,
      ...OPEN_GATES,
    };
    const logger = recordingLogger();
    const server = createAttestorServer(deps, logger);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const response = await post(base, t.body);
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("secret internal detail");
    expect(logger.records.find((r) => r.event === "attest-failed")?.fields.error).toBe(
      "secret internal detail",
    );
  });

  it("does not send an upstream error's detail, which can hold an RPC URL with a key, to the client", async () => {
    const t = await start();
    t.w.state.failWith = new Error("fetch failed: https://rpc.example/?api-key=SECRET");
    const response = await post(t.base, t.body);
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("SECRET");
    const logged = t.logger.records.find((r) => r.event === "draw-unavailable");
    expect(logged?.fields.detail).toBeTruthy();
  });
});

describe("what the log shows of the cap check", () => {
  it("names both totals it read when it attests and when it refuses", async () => {
    const t = await start({ config: { outstandingPrincipal: 5n * USDC, forfeitedUnpaid: 7n * USDC } });
    await post(t.base, t.body);
    await post(t.base, { ...t.body, principal: "1" });
    const lines = t.logger.records.filter((r) => r.event === "draw-attested" || r.event === "draw-refused");
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line.fields.totals).toEqual({
        outstandingPrincipal: 5n * USDC,
        forfeitedUnpaid: 7n * USDC,
        maxOutstanding: 1_000n * USDC,
      });
    }
  });
});

describe("POST /preflight", () => {
  it("answers 200 for a Player who would not be refused, signing and keeping nothing", async () => {
    const t = await start();
    const response = await post(t.base, { player: t.body.player, principal: t.body.principal }, "/preflight");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, totals: { maxOutstanding: "1000000000" } });
    expect(t.w.state.blockhashCalls).toBe(0);
  });

  it("answers 422 with the same reason the real path gives, and 503 when it could not check", async () => {
    const t = await start({ config: { paused: true } });
    const pre = await post(t.base, { player: t.body.player, principal: t.body.principal }, "/preflight");
    expect(pre.status).toBe(422);
    const real = await post(t.base, t.body);
    expect((await pre.json()).reason).toBe((await real.json()).reason);
    t.w.state.failWith = new Error("rpc down");
    expect(
      (await post(t.base, { player: t.body.player, principal: t.body.principal }, "/preflight")).status,
    ).toBe(503);
  });

  it("is limited per address like the attest route", async () => {
    const t = await start({}, { rateLimitPerMinute: 2, now: () => 1 });
    const body = { player: t.body.player, principal: t.body.principal };
    const statuses = [] as number[];
    for (let i = 0; i < 4; i++) statuses.push((await post(t.base, body, "/preflight")).status);
    expect(statuses).toEqual([200, 200, 429, 429]);
  });
});

describe("a request shaped like the old browser's", () => {
  it("reaches the Attestor and is refused with the reason `invalid-request`, signing nothing", async () => {
    const t = await start();
    const old = {
      card: CARD,
      player: t.w.player.address,
      principal: (20n * USDC).toString(),
      quote: REAL_QUOTE,
    };
    const response = await post(t.base, old);
    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body).toMatchObject({ ok: false, kind: "refused", reason: "invalid-request" });
    expect(body.transaction).toBeUndefined();
    expect(t.w.state.blockhashCalls).toBe(0);
  });
});

describe("GET /health", () => {
  it("answers ok and names the Attestor's public key", async () => {
    const t = await start();
    const response = await fetch(`${t.base}/health`);
    expect(await response.json()).toEqual({ ok: true, attestor: t.w.attestor.address });
  });
});

describe("the per-address limit", () => {
  it("answers 429 with a named reason past the limit, and serves again once the minute is over", async () => {
    let now = 1_000_000;
    const t = await start({}, { rateLimitPerMinute: 3, now: () => now });
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) statuses.push((await post(t.base, t.body)).status);
    expect(statuses).toEqual([200, 200, 200, 429, 429]);
    const limited = await post(t.base, t.body);
    expect(await limited.json()).toMatchObject({ ok: false, kind: "rate-limited", reason: "rate-limited" });
    expect(limited.headers.get("retry-after")).toBeTruthy();
    expect(t.logger.records.filter((r) => r.event === "draw-rate-limited").length).toBeGreaterThan(0);
    now += 61_000;
    expect((await post(t.base, t.body)).status).toBe(200);
  });

  it("does not count the health check, and does not call the Attestor for a limited request", async () => {
    const t = await start({}, { rateLimitPerMinute: 1, now: () => 5 });
    for (let i = 0; i < 4; i++) expect((await fetch(`${t.base}/health`)).status).toBe(200);
    expect((await post(t.base, t.body)).status).toBe(200);
    t.w.state.blockhashCalls = 0;
    expect((await post(t.base, t.body)).status).toBe(429);
    expect(t.w.state.blockhashCalls).toBe(0);
  });
});
