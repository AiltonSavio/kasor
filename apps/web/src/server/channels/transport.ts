import { BOTS, type BotNetwork, type Platform } from "./bots";
import type { BotSettings } from "./settings";

export type PlatformRequest = {
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  /** Telegram's method name, or Discord's path after `/api/v10/`. */
  path: string;
  body?: unknown;
};

export type PlatformAnswer =
  | { ok: true; result: unknown }
  | {
      ok: false;
      reason: "off" | "wrong-bot" | "bad-call" | "timeout" | "unreachable" | "refused" | "unreadable";
      status?: number;
      /** How long the platform asked us to wait before the next call. */
      retryAfterMs?: number;
    };

const PATH = /^[A-Za-z0-9_@-]+(?:\/[A-Za-z0-9_@-]+)*$/;

/**
 * Every call the origin makes to Telegram or Discord (docs/adr/0023, "Credentials"). A call goes out only while its
 * bot is on (`settings.ts`), and only once that token has proved to be its network's bot; with the bot off nothing is
 * sent. It never throws and returns only a structured answer: no URL (Telegram's carries the token), header, body or
 * exception text reaches the answer or a log.
 */
export function botTransport(options: {
  settings: BotSettings;
  network: BotNetwork;
  fetch?: typeof fetch;
  timeoutMs?: number;
  log?: (line: string) => void;
}) {
  const send = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const log = options.log ?? ((line: string) => console.log(line));
  const proved = new Map<Platform, { token: string; ours: boolean }>();

  const failed = (platform: Platform, path: string, answer: PlatformAnswer & { ok: false }) => {
    log(JSON.stringify({ msg: "bot-call-failed", platform, path, ...answer }));
    return answer;
  };

  async function exchange(
    platform: Platform,
    token: string,
    request: PlatformRequest,
  ): Promise<PlatformAnswer> {
    const telegram = platform === "telegram";
    const url = telegram
      ? `https://api.telegram.org/bot${token}/${request.path}`
      : `https://discord.com/api/v10/${request.path}`;
    const headers: Record<string, string> = telegram ? {} : { authorization: `Bot ${token}` };
    if (request.body !== undefined) headers["content-type"] = "application/json";
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => {
        abort.abort();
        resolve("timeout");
      }, timeoutMs);
    });
    try {
      const response = await Promise.race([
        send(url, {
          method: request.method,
          headers,
          body: request.body === undefined ? undefined : JSON.stringify(request.body),
          signal: abort.signal,
        }),
        late,
      ]);
      if (response === "timeout") return { ok: false, reason: "timeout" };
      const text = await Promise.race([response.text(), late]);
      if (text === "timeout") return { ok: false, reason: "timeout" };
      if (response.status === 204) return { ok: true, result: null };
      let parsed: {
        ok?: boolean;
        result?: unknown;
        retry_after?: number;
        parameters?: { retry_after?: number };
      };
      try {
        parsed = JSON.parse(text);
      } catch {
        return { ok: false, reason: "unreadable", status: response.status };
      }
      if (response.ok && (!telegram || parsed.ok === true))
        return { ok: true, result: telegram ? parsed.result : parsed };
      const wait = telegram ? parsed.parameters?.retry_after : parsed.retry_after;
      return {
        ok: false,
        reason: "refused",
        status: response.status,
        ...(typeof wait === "number" && wait >= 0 ? { retryAfterMs: Math.ceil(wait * 1000) } : {}),
      };
    } catch {
      return abort.signal.aborted ? { ok: false, reason: "timeout" } : { ok: false, reason: "unreachable" };
    } finally {
      clearTimeout(timer);
    }
  }

  /** Whether this token is the network's bot, asked of the platform once per token. */
  async function ours(platform: Platform, token: string): Promise<PlatformAnswer | undefined> {
    const known = proved.get(platform);
    if (known?.token === token) return known.ours ? undefined : { ok: false, reason: "wrong-bot" };
    const bot = BOTS[options.network];
    const answer =
      platform === "telegram"
        ? await exchange(platform, token, { method: "POST", path: "getMe" })
        : await exchange(platform, token, { method: "GET", path: "applications/@me" });
    if (!answer.ok) return failed(platform, "identity", answer);
    const found = answer.result as { username?: unknown; id?: unknown } | null;
    const matches =
      platform === "telegram"
        ? found?.username === bot.telegram.username
        : found?.id === bot.discord.applicationId;
    proved.set(platform, { token, ours: matches });
    if (matches) return undefined;
    log(JSON.stringify({ msg: "bot-wrong-identity", platform, network: options.network }));
    return { ok: false, reason: "wrong-bot" };
  }

  return {
    async call(platform: Platform, request: PlatformRequest): Promise<PlatformAnswer> {
      if (!PATH.test(request.path)) return { ok: false, reason: "bad-call" };
      const token = options.settings.token(platform);
      if (!token) return { ok: false, reason: "off" };
      const refused = await ours(platform, token);
      if (refused) return refused;
      const answer = await exchange(platform, token, request);
      return answer.ok ? answer : failed(platform, request.path, answer);
    },
  };
}

export type BotTransport = ReturnType<typeof botTransport>;
