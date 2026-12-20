import { describe, expect, it } from "vitest";
import { telegramWebhookSecret } from "../src/server/channels/bots";
import { type Front, serve } from "../worker/entry";

const NOW = Date.UTC(2026, 11, 19, 12);
const SHARED = "a".repeat(64);
const ROTATED = "b".repeat(64);
const hex = (bytes: ArrayBuffer | Uint8Array) =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function discordKeys() {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const publicKey = hex(await crypto.subtle.exportKey("raw", pair.publicKey));
  const sign = async (timestamp: string, body: string) =>
    hex(await crypto.subtle.sign("Ed25519", pair.privateKey, new TextEncoder().encode(timestamp + body)));
  return { publicKey, sign };
}

function front(over: Partial<Front> = {}, discord?: { applicationId: string; publicKey: string }) {
  const seen: Request[] = [];
  const f: Front = {
    network: "devnet",
    country: "BR",
    visitor: "203.0.113.7",
    app: async () => new Response("app"),
    origin: async (request) => {
      seen.push(request);
      return Response.json({ from: "origin" });
    },
    mark: (response) => response,
    channels: { sharedSecret: SHARED, now: () => NOW, ...(discord ? { discord } : {}) },
    ...over,
  };
  return { f, seen };
}

const post = (path: string, body: string, headers: Record<string, string>, host = "beta.kasor.app") =>
  new Request(`https://${host}${path}`, {
    method: "POST",
    body,
    headers: { "content-type": "application/json", ...headers },
  });
const TELEGRAM_UPDATE = JSON.stringify({ update_id: 7, message: { text: "/pack" } });
const telegram = async (secret: string, host?: string) =>
  post("/api/hooks/telegram", TELEGRAM_UPDATE, { "x-telegram-bot-api-secret-token": secret }, host);

describe("the Worker's door for platform calls", () => {
  it("passes a Telegram call that carries the network's secret to the origin, body unchanged", async () => {
    const { f, seen } = front();
    const answer = await serve(await telegram(await telegramWebhookSecret(SHARED, "devnet")), f);
    expect(answer.status).toBe(200);
    expect(answer.headers.get("cache-control")).toBe("no-store");
    expect(seen).toHaveLength(1);
    expect(seen[0].method).toBe("POST");
    expect(new URL(seen[0].url).pathname).toBe("/api/hooks/telegram");
    expect(await seen[0].text()).toBe(TELEGRAM_UPDATE);
    expect(seen[0].headers.get("x-telegram-bot-api-secret-token")).toBeNull();
  });

  it("refuses a Telegram call with a wrong, missing or other network's secret, and the origin never sees it", async () => {
    const { f, seen } = front();
    for (const secret of ["", "x".repeat(64), await telegramWebhookSecret(SHARED, "mainnet")]) {
      expect((await serve(await telegram(secret), f)).status).toBe(401);
    }
    expect(seen).toEqual([]);
  });

  it("accepts the secret derived from either value while the shared secret is rotated", async () => {
    const { f, seen } = front({ channels: { sharedSecret: `${SHARED},${ROTATED}`, now: () => NOW } });
    for (const value of [SHARED, ROTATED])
      expect((await serve(await telegram(await telegramWebhookSecret(value, "devnet")), f)).status).toBe(200);
    expect(seen).toHaveLength(2);
  });

  it("answers platform calls outside the country rules", async () => {
    const { f, seen } = front({ network: "mainnet", country: "US" });
    const call = await telegram(await telegramWebhookSecret(SHARED, "mainnet"), "kasor.app");
    expect((await serve(call, f)).status).toBe(200);
    expect(seen).toHaveLength(1);
  });

  it("refuses everything else at that address: another host, method or path, and a Worker with no origin or secret", async () => {
    const secret = await telegramWebhookSecret(SHARED, "devnet");
    const { f, seen } = front();
    const others = [
      await telegram(secret, "devnet.kasor.app"),
      new Request("https://beta.kasor.app/api/hooks/telegram", {
        headers: { "x-telegram-bot-api-secret-token": secret },
      }),
      post("/api/hooks/slack", TELEGRAM_UPDATE, { "x-telegram-bot-api-secret-token": secret }),
      post("/api/hooks/telegram/x", TELEGRAM_UPDATE, { "x-telegram-bot-api-secret-token": secret }),
      post("/api/hooks", TELEGRAM_UPDATE, {}),
    ];
    for (const call of others) expect((await serve(call, f)).status).toBe(404);
    expect((await serve(await telegram(secret), front({ origin: undefined }).f)).status).toBe(404);
    expect((await serve(await telegram(secret), front({ channels: { now: () => NOW } }).f)).status).toBe(404);
    expect(seen).toEqual([]);
  });

  it("passes a Discord interaction signed for our application and fresh", async () => {
    const keys = await discordKeys();
    const { f, seen } = front({}, { applicationId: "42", publicKey: keys.publicKey });
    const body = JSON.stringify({ type: 1, application_id: "42" });
    const timestamp = String(NOW / 1000 - 30);
    const call = post("/api/hooks/discord", body, {
      "x-signature-ed25519": await keys.sign(timestamp, body),
      "x-signature-timestamp": timestamp,
    });
    expect((await serve(call, f)).status).toBe(200);
    expect(seen).toHaveLength(1);
    expect(new URL(seen[0].url).pathname).toBe("/api/hooks/discord");
    expect(await seen[0].text()).toBe(body);
  });

  it("refuses a Discord interaction that is unsigned, signed for other bytes, stale or for another application", async () => {
    const keys = await discordKeys();
    const { f, seen } = front({}, { applicationId: "42", publicKey: keys.publicKey });
    const body = JSON.stringify({ type: 1, application_id: "42" });
    const fresh = String(NOW / 1000);
    const stale = String(NOW / 1000 - 301);
    const other = JSON.stringify({ type: 1, application_id: "43" });
    const calls = [
      post("/api/hooks/discord", body, {}),
      post("/api/hooks/discord", body, { "x-signature-ed25519": "00", "x-signature-timestamp": fresh }),
      post("/api/hooks/discord", body, {
        "x-signature-ed25519": await keys.sign(fresh, `${body} `),
        "x-signature-timestamp": fresh,
      }),
      post("/api/hooks/discord", body, {
        "x-signature-ed25519": await keys.sign(stale, body),
        "x-signature-timestamp": stale,
      }),
      post("/api/hooks/discord", other, {
        "x-signature-ed25519": await keys.sign(fresh, other),
        "x-signature-timestamp": fresh,
      }),
    ];
    for (const call of calls) expect((await serve(call, f)).status).toBe(401);
    expect(seen).toEqual([]);
  });

  it("refuses a call larger than any update the platforms send, before reading it whole", async () => {
    const { f, seen } = front();
    const big = post("/api/hooks/telegram", "x".repeat(70_000), {
      "x-telegram-bot-api-secret-token": await telegramWebhookSecret(SHARED, "devnet"),
    });
    expect((await serve(big, f)).status).toBe(413);
    expect(seen).toEqual([]);
  });

  it("refuses a Telegram call without its secret before reading the body", async () => {
    const { f, seen } = front();
    const big = post("/api/hooks/telegram", "x".repeat(70_000), {
      "x-telegram-bot-api-secret-token": "wrong",
    });
    expect((await serve(big, f)).status).toBe(401);
    expect(big.bodyUsed).toBe(false);
    expect(seen).toEqual([]);
  });

  it("answers 503 when the origin cannot be reached, so the platform tries again", async () => {
    const { f } = front({
      origin: async () => {
        throw new Error("tunnel down");
      },
    });
    const answer = await serve(await telegram(await telegramWebhookSecret(SHARED, "devnet")), f);
    expect(answer.status).toBe(503);
  });
});
