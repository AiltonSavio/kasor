import { describe, expect, it, vi } from "vitest";
import { type Platform, telegramWebhookSecret } from "../src/server/channels/bots";
import { botRegistration } from "../src/server/channels/register";
import { botTransport } from "../src/server/channels/transport";

const TELEGRAM = `123456789:${"T".repeat(35)}`;
const DISCORD = `${"M".repeat(26)}.Gabcde.${"x".repeat(38)}`;

function fakePlatforms() {
  const calls: { path: string; method: string; body: unknown }[] = [];
  let down = false;
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const path = url.startsWith("https://api.telegram.org/")
      ? (url.split("/").pop() ?? "")
      : url.split("/api/v10/")[1];
    calls.push({
      path,
      method: init?.method ?? "GET",
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    if (path === "getMe") return Response.json({ ok: true, result: { username: "kasor_beta_bot" } });
    if (path === "applications/@me" && init?.method === "GET")
      return Response.json({ id: "1583512941519704208" });
    if (down) return new Response("busy", { status: 502 });
    return url.includes("telegram") ? Response.json({ ok: true, result: true }) : Response.json({});
  });
  return {
    fetch: fetch as unknown as typeof globalThis.fetch,
    calls,
    setDown: (value: boolean) => {
      down = value;
    },
  };
}

function start(
  tokens: Partial<Record<Platform, string>>,
  sharedSecret: string,
  fake = fakePlatforms(),
  now = () => 0,
) {
  const settings = { token: (p: Platform) => tokens[p] };
  const transport = botTransport({ settings, network: "devnet", fetch: fake.fetch, log: () => {} });
  return {
    fake,
    registration: botRegistration({
      settings,
      transport,
      network: "devnet",
      sharedSecret,
      log: () => {},
      now,
    }),
  };
}

const registered = (fake: ReturnType<typeof fakePlatforms>) =>
  fake.calls.filter(
    (c) => c.path === "setWebhook" || (c.path === "applications/@me" && c.method === "PATCH"),
  );

describe("registering the bots' addresses with the platforms", () => {
  it("calls neither platform while both bots are off", async () => {
    const { fake, registration } = start({}, "a".repeat(64));
    await registration.sync();
    await registration.sync();
    expect(fake.fetch).not.toHaveBeenCalled();
  });

  it("gives Telegram the network's address and the derived secret, once while nothing changes", async () => {
    const { fake, registration } = start({ telegram: TELEGRAM }, "a".repeat(64));
    await registration.sync();
    await registration.sync();
    expect(registered(fake)).toEqual([
      {
        path: "setWebhook",
        method: "POST",
        body: {
          url: "https://beta.kasor.app/api/hooks/telegram",
          secret_token: await telegramWebhookSecret("a".repeat(64), "devnet"),
          allowed_updates: ["message", "my_chat_member"],
        },
      },
    ]);
  });

  it("registers the new secret when the origin starts again after the shared secret rotated", async () => {
    const fake = fakePlatforms();
    await start({ telegram: TELEGRAM }, "a".repeat(64), fake).registration.sync();
    await start({ telegram: TELEGRAM }, `${"b".repeat(64)},${"a".repeat(64)}`, fake).registration.sync();
    expect(registered(fake).map((c) => (c.body as { secret_token: string }).secret_token)).toEqual([
      await telegramWebhookSecret("a".repeat(64), "devnet"),
      await telegramWebhookSecret("b".repeat(64), "devnet"),
    ]);
  });

  it("gives Discord the network's interactions address", async () => {
    const { fake, registration } = start({ discord: DISCORD }, "a".repeat(64));
    await registration.sync();
    expect(registered(fake)).toEqual([
      {
        path: "applications/@me",
        method: "PATCH",
        body: { interactions_endpoint_url: "https://beta.kasor.app/api/hooks/discord" },
      },
    ]);
  });

  it("registers a bot switched on later with no restart, and tries a failed registration again", async () => {
    const tokens: Partial<Record<Platform, string>> = {};
    const { fake, registration } = start(tokens, "a".repeat(64));
    await registration.sync();
    tokens.discord = DISCORD;
    fake.setDown(true);
    await registration.sync();
    fake.setDown(false);
    await registration.sync();
    await registration.sync();
    expect(registered(fake)).toHaveLength(2);
  });

  it("registers again every hour, in case a platform dropped the address", async () => {
    let clock = 0;
    const { fake, registration } = start({ telegram: TELEGRAM }, "a".repeat(64), undefined, () => clock);
    await registration.sync();
    clock = 59 * 60_000;
    await registration.sync();
    clock = 61 * 60_000;
    await registration.sync();
    expect(registered(fake)).toHaveLength(2);
  });
});
