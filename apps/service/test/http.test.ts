import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { AttestDeps } from "../src/attestor";
import { createAttestorServer } from "../src/http";
import { recordingLogger } from "../src/log";
import {
  CARD,
  fakeCc,
  fakeChain,
  NOW,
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

async function start(configure: Parameters<typeof world>[0] = {}) {
  const w = await world(configure);
  const deps: AttestDeps = {
    attestor: w.attestor,
    chain: fakeChain(w.state),
    cc: fakeCc({ kind: "window", windowEnd: REAL_WINDOW_END, price: REAL_PRICE }),
    now: () => NOW,
  };
  const logger = recordingLogger();
  const server = createAttestorServer(deps, logger);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const body = {
    card: CARD,
    player: w.player.address,
    principal: (20n * USDC).toString(),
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
    const deps = { attestor: t.w.attestor, chain: fakeChain(t.w.state), cc: broken.cc, now: () => NOW };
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

describe("GET /health", () => {
  it("answers ok and names the Attestor's public key", async () => {
    const t = await start();
    const response = await fetch(`${t.base}/health`);
    expect(await response.json()).toEqual({ ok: true, attestor: t.w.attestor.address });
  });
});
