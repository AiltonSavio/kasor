import {
  type BotNetwork,
  hookUrl,
  PLATFORMS,
  type Platform,
  sharedSecrets,
  telegramWebhookSecret,
} from "./bots";
import type { BotSettings } from "./settings";
import type { BotTransport } from "./transport";

/** A platform can drop an address (after failed deliveries, or by hand), so a registration is made again this often. */
const AGAIN_MS = 60 * 60_000;

/**
 * Tells each platform where to call this network's site (`worker/hooks.ts` checks the calls). A bot is registered
 * when it is on and was not yet registered with its current token and secret: at a live start, on the first sync
 * after a deploy switches it on, and every hour after. The origin starts again with a rotated shared secret, so a rotation reaches Telegram
 * then. A failed registration is tried again on the next sync; a bot that is off is never called.
 */
export function botRegistration(options: {
  settings: BotSettings;
  transport: BotTransport;
  network: BotNetwork;
  sharedSecret: string | undefined;
  log?: (line: string) => void;
  now?: () => number;
}) {
  const log = options.log ?? ((line: string) => console.log(line));
  const now = options.now ?? Date.now;
  const done = new Map<Platform, { token: string; at: number }>();
  const secret = sharedSecrets(options.sharedSecret)[0];

  async function register(platform: Platform) {
    if (platform === "telegram") {
      if (!secret) return false;
      const answer = await options.transport.call("telegram", {
        method: "POST",
        path: "setWebhook",
        body: {
          url: hookUrl(options.network, "telegram"),
          secret_token: await telegramWebhookSecret(secret, options.network),
          allowed_updates: ["message", "my_chat_member"],
        },
      });
      return answer.ok;
    }
    const answer = await options.transport.call("discord", {
      method: "PATCH",
      path: "applications/@me",
      body: { interactions_endpoint_url: hookUrl(options.network, "discord") },
    });
    return answer.ok;
  }

  return {
    async sync() {
      for (const platform of PLATFORMS) {
        const token = options.settings.token(platform);
        if (!token) {
          done.delete(platform);
          continue;
        }
        const last = done.get(platform);
        if (last?.token === token && now() - last.at < AGAIN_MS) continue;
        if (await register(platform)) {
          done.set(platform, { token, at: now() });
          log(JSON.stringify({ msg: "bot-registered", platform, network: options.network }));
        }
      }
    },
  };
}
