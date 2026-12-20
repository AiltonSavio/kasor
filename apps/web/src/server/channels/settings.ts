import { existsSync, readFileSync, statSync } from "node:fs";
import { parseEnv } from "node:util";
import type { Platform } from "./bots";

const SWITCH: Record<Platform, { on: string; token: string }> = {
  telegram: { on: "TELEGRAM_BOT", token: "TELEGRAM_BOT_TOKEN" },
  discord: { on: "DISCORD_BOT", token: "DISCORD_BOT_TOKEN" },
};

export type BotSettings = {
  /** The platform's bot token while its bot is on, else nothing: no call may go out without it. */
  token(platform: Platform): string | undefined;
};

/**
 * The bots' settings file the deploy writes (`scripts/deploy/origin-receive.py`, `bots`) and the operator's off file.
 * Each ask looks at both again, and reads the settings only when the file changed, so a deploy that changes them, or
 * an operator who creates or removes the off file, takes effect with no restart. The tokens never enter the process's
 * environment. A trial or held server is given no file, and every bot is off there.
 */
export function botSettings(paths: { file?: string; off?: string }): BotSettings {
  let seen = "";
  let values: Record<string, string | undefined> = {};
  const read = () => {
    if (!paths.file) return {};
    let stamp: string;
    try {
      const stat = statSync(paths.file);
      stamp = `${stat.mtimeMs}:${stat.size}:${stat.ino}`;
    } catch {
      seen = "";
      return {};
    }
    if (stamp !== seen) {
      try {
        values = parseEnv(readFileSync(paths.file, "utf8"));
        seen = stamp;
      } catch {
        return {};
      }
    }
    return values;
  };
  return {
    token(platform) {
      if (paths.off && existsSync(paths.off)) return undefined;
      const now = read();
      const token = now[SWITCH[platform].token];
      return now[SWITCH[platform].on] === "on" && token ? token : undefined;
    },
  };
}

/** The settings the origin was started with (`BOTS_FILE`, `BOTS_OFF_FILE`, set only on the enabled live server). */
export const originBotSettings = () =>
  botSettings({ file: process.env.BOTS_FILE, off: process.env.BOTS_OFF_FILE });
