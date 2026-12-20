import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Platform } from "../src/server/channels/bots";
import { botTransport } from "../src/server/channels/transport";

const TELEGRAM = `123456789:${"T".repeat(35)}`;
const DISCORD = `${"M".repeat(26)}.Gabcde.${"x".repeat(38)}`;
const OTHER_TELEGRAM = `987654321:${"U".repeat(35)}`;

type Seen = { url: string; method: string; headers: Headers; body?: string };

/** A fake of both platforms' HTTP shapes. `fail` decides how a call other than the bot's identity ends. */
function platforms(fail?: (call: Seen) => Promise<Response> | Response | undefined, me = "kasor_beta_bot") {
  const seen: Seen[] = [];
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const call: Seen = {
      url: String(input),
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: init?.body as string | undefined,
    };
    seen.push(call);
    if (call.url.endsWith("/getMe")) return Response.json({ ok: true, result: { username: me } });
    if (call.url.endsWith("/applications/@me") && call.method === "GET")
      return Response.json({ id: me === "kasor_beta_bot" ? "1583512941519704208" : "1" });
    const failed = await fail?.(call);
    if (failed) return failed;
    return call.url.includes("telegram")
      ? Response.json({ ok: true, result: { done: true } })
      : Response.json({ done: true });
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, seen };
}

const on = (platform: Platform) => (asked: Platform) =>
  asked === platform ? (platform === "telegram" ? TELEGRAM : DISCORD) : undefined;

let printed: string[];
beforeEach(() => {
  printed = [];
  for (const level of ["log", "error", "warn", "info", "debug"] as const)
    vi.spyOn(console, level).mockImplementation((...args) => {
      printed.push(args.map(String).join(" "));
    });
});
afterEach(() => vi.restoreAllMocks());

function transport(
  token: (platform: Platform) => string | undefined,
  fake: ReturnType<typeof platforms>,
  timeoutMs = 1000,
) {
  const logs: string[] = [];
  const t = botTransport({
    settings: { token },
    network: "devnet",
    fetch: fake.fetch,
    timeoutMs,
    log: (line) => logs.push(line),
  });
  return { t, logs };
}

describe("the one way out to Telegram and Discord", () => {
  it("makes no call at all while a bot is off", async () => {
    const fake = platforms();
    const { t } = transport(() => undefined, fake);
    expect(await t.call("telegram", { method: "POST", path: "sendMessage", body: { text: "hi" } })).toEqual({
      ok: false,
      reason: "off",
    });
    expect(await t.call("discord", { method: "GET", path: "applications/@me" })).toEqual({
      ok: false,
      reason: "off",
    });
    expect(fake.fetch).not.toHaveBeenCalled();
  });

  it("checks the bot is its network's before its first call, then calls Telegram with JSON", async () => {
    const fake = platforms();
    const { t } = transport(on("telegram"), fake);
    expect(await t.call("telegram", { method: "POST", path: "setWebhook", body: { url: "u" } })).toEqual({
      ok: true,
      result: { done: true },
    });
    await t.call("telegram", { method: "POST", path: "sendMessage", body: {} });
    expect(fake.seen.map((s) => s.url.split("/").pop())).toEqual(["getMe", "setWebhook", "sendMessage"]);
    expect(fake.seen[1].url).toBe(`https://api.telegram.org/bot${TELEGRAM}/setWebhook`);
    expect(JSON.parse(fake.seen[1].body ?? "")).toEqual({ url: "u" });
  });

  it("calls Discord with the bot's authorization after checking the application", async () => {
    const fake = platforms();
    const { t } = transport(on("discord"), fake);
    const answer = await t.call("discord", { method: "PATCH", path: "applications/@me", body: { x: 1 } });
    expect(answer).toEqual({ ok: true, result: { done: true } });
    expect(fake.seen[1].url).toBe("https://discord.com/api/v10/applications/@me");
    expect(fake.seen[1].headers.get("authorization")).toBe(`Bot ${DISCORD}`);
  });

  it("refuses every call of a bot that is not its network's, and says so once", async () => {
    const fake = platforms(undefined, "someone_else_bot");
    const { t, logs } = transport(on("telegram"), fake);
    for (let i = 0; i < 3; i++)
      expect(await t.call("telegram", { method: "POST", path: "sendMessage" })).toEqual({
        ok: false,
        reason: "wrong-bot",
      });
    expect(fake.seen).toHaveLength(1);
    expect(logs.filter((l) => l.includes("bot-wrong-identity"))).toHaveLength(1);
  });

  it("checks again when the token changes", async () => {
    const fake = platforms();
    let token = TELEGRAM;
    const { t } = transport((p) => (p === "telegram" ? token : undefined), fake);
    await t.call("telegram", { method: "POST", path: "sendMessage" });
    token = OTHER_TELEGRAM;
    await t.call("telegram", { method: "POST", path: "sendMessage" });
    expect(fake.seen.filter((s) => s.url.endsWith("/getMe"))).toHaveLength(2);
  });

  it("refuses a path that could leave the platform's API", async () => {
    const fake = platforms();
    const { t } = transport(on("discord"), fake);
    for (const path of ["../x", "https://evil.example/x", "channels/1?x=1", "a b"])
      expect(await t.call("discord", { method: "GET", path })).toEqual({ ok: false, reason: "bad-call" });
    expect(fake.fetch).not.toHaveBeenCalled();
  });

  const failures: [string, (call: Seen) => Promise<Response> | Response, object][] = [
    [
      "a network error whose text carries the address",
      (call) => {
        throw new TypeError(`fetch failed for ${call.url} with ${call.headers.get("authorization")}`);
      },
      { ok: false, reason: "unreachable" },
    ],
    // A platform that never answers, and ignores the abort: the transport keeps its own time.
    ["a timeout", () => new Promise<Response>(() => {}), { ok: false, reason: "timeout" }],
    [
      "a refusal whose body echoes the token",
      (call) =>
        new Response(JSON.stringify({ ok: false, error_code: 401, description: `bad token ${call.url}` }), {
          status: 401,
        }),
      { ok: false, reason: "refused", status: 401 },
    ],
    [
      "a rate limit",
      (call) =>
        call.url.includes("telegram")
          ? Response.json({ ok: false, error_code: 429, parameters: { retry_after: 3 } }, { status: 429 })
          : Response.json(
              { retry_after: 1.5, message: `slow ${call.headers.get("authorization")}` },
              { status: 429 },
            ),
      { ok: false, reason: "refused", status: 429 },
    ],
    [
      "an answer that is not JSON",
      (call) => new Response(`<html>${call.url}</html>`),
      { ok: false, reason: "unreadable" },
    ],
  ];

  for (const platform of ["telegram", "discord"] as const)
    for (const [name, fail, expected] of failures)
      it(`ends ${platform}'s ${name} with a structured answer, and no token reaches an answer or a log`, async () => {
        const fake = platforms(fail);
        const { t, logs } = transport(on(platform), fake, 30);
        const answer = await t.call(platform, {
          method: "POST",
          path: platform === "telegram" ? "sendMessage" : "channels/1/messages",
        });
        expect(answer).toMatchObject(expected);
        if (name === "a rate limit")
          expect(answer).toMatchObject({ retryAfterMs: platform === "telegram" ? 3000 : 1500 });
        expect(logs.length).toBeGreaterThan(0);
        const everything = [JSON.stringify(answer), ...logs, ...printed].join("\n");
        for (const secret of [TELEGRAM, DISCORD, "T".repeat(35), "x".repeat(38)])
          expect(everything).not.toContain(secret);
        expect(everything).not.toContain("api.telegram.org");
      });
});
