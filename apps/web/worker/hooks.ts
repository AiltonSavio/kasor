import {
  BOTS,
  type BotNetwork,
  type Platform,
  sharedSecrets,
  telegramWebhookSecret,
} from "../src/server/channels/bots";

/** What the Worker needs to check a platform's call (docs/adr/0023, "Incoming calls"). */
export type Channels = {
  /** The Worker's `ORIGIN_SHARED_SECRET`; the Telegram secret is derived from it. */
  sharedSecret?: string;
  /** The Discord application calls are checked against; the network's own unless a test gives one. */
  discord?: { applicationId: string; publicKey: string };
  now?: () => number;
};

/** Larger than any update either platform sends; a bigger body is refused before it is read whole. */
const MOST_BYTES = 64 * 1024;
/** Discord's interactions carry their time; one older or newer than this is refused as a replay. */
const FRESH_SECONDS = 300;
const PATHS: Record<string, Platform> = {
  "/api/hooks/telegram": "telegram",
  "/api/hooks/discord": "discord",
};

const encoder = new TextEncoder();

/** Whether `given` equals `expected`, in time that depends only on the expected length. */
function same(given: string, expected: string) {
  const x = encoder.encode(given);
  const y = encoder.encode(expected);
  let differ = x.length ^ y.length;
  for (let i = 0; i < y.length; i++) differ |= (x[i] ?? 0) ^ y[i];
  return differ === 0;
}

const bytesOf = (hex: string) =>
  /^(?:[0-9a-f]{2})+$/i.test(hex)
    ? Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16))
    : null;

async function readBody(request: Request): Promise<Uint8Array<ArrayBuffer> | null> {
  if (Number(request.headers.get("content-length") ?? 0) > MOST_BYTES) return null;
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MOST_BYTES) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  const body = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    body.set(part, at);
    at += part.length;
  }
  return body;
}

async function telegramCalled(request: Request, network: BotNetwork, channels: Channels) {
  const given = request.headers.get("x-telegram-bot-api-secret-token") ?? "";
  let accepted = false;
  for (const value of sharedSecrets(channels.sharedSecret))
    if (same(given, await telegramWebhookSecret(value, network))) accepted = true;
  return accepted;
}

async function discordCalled(request: Request, body: Uint8Array, network: BotNetwork, channels: Channels) {
  const app = channels.discord ?? BOTS[network].discord;
  const timestamp = request.headers.get("x-signature-timestamp") ?? "";
  const signature = bytesOf(request.headers.get("x-signature-ed25519") ?? "");
  const key = bytesOf(app.publicKey);
  const now = (channels.now ?? Date.now)() / 1000;
  if (!/^\d{1,12}$/.test(timestamp) || Math.abs(now - Number(timestamp)) > FRESH_SECONDS) return false;
  if (signature?.length !== 64 || key?.length !== 32) return false;
  const signed = new Uint8Array(timestamp.length + body.length);
  signed.set(encoder.encode(timestamp));
  signed.set(body, timestamp.length);
  const verifier = await crypto.subtle.importKey("raw", key, { name: "Ed25519" }, false, ["verify"]);
  if (!(await crypto.subtle.verify("Ed25519", verifier, signature, signed))) return false;
  try {
    return (
      (JSON.parse(new TextDecoder().decode(body)) as { application_id?: unknown }).application_id ===
      app.applicationId
    );
  } catch {
    return false;
  }
}

const refuse = (status: number) => new Response(null, { status, headers: { "cache-control": "no-store" } });

/**
 * A platform's call on `/api/hooks/<platform>`: checked here, before anything parses it, then passed to the origin.
 * Only the network's own site answers, only with a shared secret and an origin to pass to; anything else at that
 * address is refused. The check fails with 401, which Discord's own test of the address expects.
 */
export async function platformCall(
  request: Request,
  url: URL,
  network: BotNetwork,
  channels: Channels | undefined,
  origin: ((request: Request) => Promise<Response>) | undefined,
): Promise<Response> {
  const platform = PATHS[url.pathname];
  if (
    !platform ||
    request.method !== "POST" ||
    url.hostname !== new URL(BOTS[network].site).hostname ||
    !origin ||
    !channels ||
    sharedSecrets(channels.sharedSecret).length === 0
  )
    return refuse(404);
  // Telegram's secret is a header, checked before a byte of the body is read; Discord signs the body itself.
  if (platform === "telegram" && !(await telegramCalled(request, network, channels))) return refuse(401);
  const body = await readBody(request);
  if (!body) return refuse(413);
  if (platform === "discord" && !(await discordCalled(request, body, network, channels))) return refuse(401);
  let answer: Response;
  try {
    answer = await origin(
      new Request(url, {
        method: "POST",
        body,
        headers: { "content-type": request.headers.get("content-type") ?? "application/json" },
      }),
    );
  } catch {
    return refuse(503);
  }
  const passed = new Response(answer.body, answer);
  passed.headers.set("cache-control", "no-store");
  return passed;
}
