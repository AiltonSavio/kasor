import { describe, expect, it } from "vitest";
import { ConfigError, loadAttestorConfig, loadBotConfig } from "../src/env";
import { BOT_ENV, SERVICE_ENV } from "./support";

const common = SERVICE_ENV;
const attestorEnv = {
  ...common,
  CC_TREASURY_ACCOUNT: "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq",
  ALLOWED_PLAYERS: "*",
  ATTESTOR_KEY_FILE: "/keys/attestor.json",
  LOOKUP_TABLE: "Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs",
};
const botEnv = BOT_ENV;

const problems = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    throw error;
  }
  return [];
};

describe("Attestor configuration", () => {
  it("reads a valid environment and fills the defaults", () => {
    expect(loadAttestorConfig(attestorEnv)).toMatchObject({
      rpcUrl: "https://api.devnet.solana.com",
      ccApiBase: "https://dev-gacha.collectorcrypt.com",
      attestorKeyFile: "/keys/attestor.json",
      host: "127.0.0.1",
      port: 8787,
      quoteMinLifetimeSecs: 60n,
      lookupTable: "Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs",
      rateLimitPerMinute: 30,
      ccMaxQueue: 20,
      allowanceTreasury: "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq",
      ccMinGapMs: 1_000,
    });
  });

  it("lists every problem at once, naming the variable", () => {
    const found = problems(() =>
      loadAttestorConfig({ RPC_URL: "ftp://x", PROGRAM_ID: "nope", ATTESTOR_HTTP_PORT: "70000" }),
    );
    const names = found.join("\n");
    for (const name of [
      "RPC_URL",
      "PROGRAM_ID",
      "CC_API_BASE",
      "ATTESTOR_KEY_FILE",
      "LOOKUP_TABLE",
      "ATTESTOR_HTTP_PORT",
    ]) {
      expect(names).toContain(name);
    }
  });

  it("refuses a program id other than the one this build of the SDK targets", () => {
    const found = problems(() =>
      loadAttestorConfig({ ...attestorEnv, PROGRAM_ID: "CcBuyM7sDhedBGLZxivBvgZVdqzrQAG66KYHgnTTEpLF" }),
    );
    expect(found.join()).toContain("PROGRAM_ID");
  });
});

describe("the buyback allowance check", () => {
  const { CC_TREASURY_ACCOUNT: _treasury, ...withoutTreasury } = attestorEnv;

  it("needs the treasury account unless it is switched off", () => {
    expect(problems(() => loadAttestorConfig(withoutTreasury)).join()).toContain("CC_TREASURY_ACCOUNT");
    const off = loadAttestorConfig({ ...withoutTreasury, CC_ALLOWANCE_CHECK: "off" });
    expect(off.allowanceTreasury).toBeUndefined();
  });

  it("switched off ignores the treasury, and anything but on or off is refused", () => {
    expect(
      loadAttestorConfig({ ...attestorEnv, CC_ALLOWANCE_CHECK: "off" }).allowanceTreasury,
    ).toBeUndefined();
    expect(loadAttestorConfig({ ...attestorEnv, CC_ALLOWANCE_CHECK: "on" }).allowanceTreasury).toBeTruthy();
    expect(problems(() => loadAttestorConfig({ ...attestorEnv, CC_ALLOWANCE_CHECK: "no" })).join()).toContain(
      "CC_ALLOWANCE_CHECK",
    );
    expect(
      problems(() => loadAttestorConfig({ ...attestorEnv, CC_TREASURY_ACCOUNT: "xyz" })).join(),
    ).toContain("CC_TREASURY_ACCOUNT");
  });
});

describe("the list of allowed wallets and the email directory", () => {
  it("everyone only on a star, otherwise a comma separated list of addresses", () => {
    expect(loadAttestorConfig(attestorEnv).allowedPlayers).toBe("everyone");
    expect(loadAttestorConfig(attestorEnv).emailStoreDir).toBeUndefined();
    const listed = loadAttestorConfig({
      ...attestorEnv,
      ALLOWED_PLAYERS:
        "4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w, 2MLihw14FcQM6araywX75XwmRsnPLwQvqHuEjWhU8zD5",
    });
    expect(listed.allowedPlayers).toHaveLength(2);
  });

  it("is required: absent, empty or misspelled stops the start, naming the variable", () => {
    const { ALLOWED_PLAYERS: _gone, ...without } = attestorEnv;
    expect(problems(() => loadAttestorConfig(without)).join()).toContain("ALLOWED_PLAYERS is required");
    expect(problems(() => loadAttestorConfig({ ...without, ALLOWED_PLAYERS: "" })).join()).toContain(
      "ALLOWED_PLAYERS",
    );
    expect(problems(() => loadAttestorConfig({ ...without, ALLOWED_PLAYER: "*" })).join()).toContain(
      "ALLOWED_PLAYERS",
    );
    for (const wrong of ["everyone", "all", "**", "4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w,*"]) {
      expect(problems(() => loadAttestorConfig({ ...attestorEnv, ALLOWED_PLAYERS: wrong })).join()).toContain(
        "ALLOWED_PLAYERS",
      );
    }
  });

  it("refuses a list that holds something that is not an address, naming the variable", () => {
    const found = problems(() => loadAttestorConfig({ ...attestorEnv, ALLOWED_PLAYERS: "4f1Ze79z,xyz" }));
    expect(found.join()).toContain("ALLOWED_PLAYERS");
  });
});

describe("the email is switched off", () => {
  it("refuses to start when EMAIL_STORE_DIR is set, for the Attestor and for the Bot, with a clear message", () => {
    const attestor = problems(() =>
      loadAttestorConfig({ ...attestorEnv, EMAIL_STORE_DIR: "/var/lib/emails" }),
    );
    expect(attestor.join()).toMatch(/EMAIL_STORE_DIR is set, but the email is not switched on: unset it/);
    const bot = problems(() => loadBotConfig({ ...botEnv, EMAIL_STORE_DIR: "/var/lib/emails" }));
    expect(bot.join()).toMatch(/EMAIL_STORE_DIR is set, but the email is not switched on: unset it/);
  });

  it("starts with no store, and says so in the config", () => {
    expect(loadAttestorConfig(attestorEnv).emailStoreDir).toBeUndefined();
    expect(loadBotConfig(botEnv).emailStoreDir).toBeUndefined();
  });
});

describe("the operator's switch to forfeit on unknown answers", () => {
  it("is off unless the variable is set, and reads it as a whole number of seconds", () => {
    expect(loadBotConfig(botEnv).forfeitWhenUnknownAfterSecs).toBeUndefined();
    expect(
      loadBotConfig({ ...botEnv, FORFEIT_WHEN_UNKNOWN_AFTER_SECS: "172800" }).forfeitWhenUnknownAfterSecs,
    ).toBe(172_800);
  });

  it("refuses a value that is not a number or is shorter than an hour", () => {
    for (const bad of ["soon", "10", "-5", "1.5"]) {
      expect(
        problems(() => loadBotConfig({ ...botEnv, FORFEIT_WHEN_UNKNOWN_AFTER_SECS: bad })).join(),
      ).toContain("FORFEIT_WHEN_UNKNOWN_AFTER_SECS");
    }
  });
});

describe("the Bot's state directory and sender", () => {
  it("requires BOT_STATE_DIR, so a Settle's signature is always written somewhere", () => {
    const { BOT_STATE_DIR: _gone, ...without } = botEnv;
    expect(problems(() => loadBotConfig(without)).join()).toContain("BOT_STATE_DIR");
  });

  it("knows one sender, the logging one, and refuses a name that is not implemented", () => {
    expect(loadBotConfig({ ...botEnv, EMAIL_SENDER: "logging" }).emailSender).toBe("logging");
    expect(problems(() => loadBotConfig({ ...botEnv, EMAIL_SENDER: "sendgrid" })).join()).toContain(
      "EMAIL_SENDER",
    );
  });
});

describe("programmable NFT settings", () => {
  const PNFT_TABLE = "HKv5pvGESQB7EQyzrypGyhJvP1YSn74uVx9mQWqEH9B8";

  it("are off unless the reviewed revision is set, and the Attestor then needs our own table", () => {
    expect(loadAttestorConfig(attestorEnv)).toMatchObject({
      pnftRuleSetRevision: undefined,
      pnftLookupTable: undefined,
    });
    expect(
      loadAttestorConfig({
        ...attestorEnv,
        PNFT_REVIEWED_RULE_SET_REVISION: "2",
        PNFT_LOOKUP_TABLE: PNFT_TABLE,
        CC_BUYBACK_PROGRAM_HASH: "cd".repeat(32),
      }),
    ).toMatchObject({ pnftRuleSetRevision: 2, pnftLookupTable: PNFT_TABLE });
    expect(
      problems(() => loadAttestorConfig({ ...attestorEnv, PNFT_REVIEWED_RULE_SET_REVISION: "2" })).join(),
    ).toContain("PNFT_LOOKUP_TABLE is required when PNFT_REVIEWED_RULE_SET_REVISION is set");
    expect(
      problems(() => loadAttestorConfig({ ...attestorEnv, PNFT_LOOKUP_TABLE: "nope" })).join(),
    ).toContain("PNFT_LOOKUP_TABLE must be a Solana address");
  });

  it("make the Attestor check the cc_buyback it was tested against too: the hash is required with the reviewed revision", () => {
    const hash = "cd".repeat(32);
    const on = { ...attestorEnv, PNFT_REVIEWED_RULE_SET_REVISION: "2", PNFT_LOOKUP_TABLE: PNFT_TABLE };
    expect(loadAttestorConfig({ ...on, CC_BUYBACK_PROGRAM_HASH: hash }).ccBuybackHash).toBe(hash);
    expect(problems(() => loadAttestorConfig(on)).join()).toContain(
      "CC_BUYBACK_PROGRAM_HASH is required when PNFT_REVIEWED_RULE_SET_REVISION is set",
    );
    expect(loadAttestorConfig(attestorEnv).ccBuybackHash).toBeUndefined();
  });

  it("read whole numbers only: no hex, no exponent, no sign, no fraction", () => {
    for (const wrong of ["0x2", "2e0", "+2", "-0", "2.0", "two"]) {
      expect(
        problems(() =>
          loadAttestorConfig({
            ...attestorEnv,
            PNFT_REVIEWED_RULE_SET_REVISION: wrong,
            PNFT_LOOKUP_TABLE: PNFT_TABLE,
          }),
        ).join(),
        JSON.stringify(wrong),
      ).toContain("PNFT_REVIEWED_RULE_SET_REVISION must be a whole number");
    }
    expect(
      loadAttestorConfig({
        ...attestorEnv,
        PNFT_REVIEWED_RULE_SET_REVISION: "08",
        PNFT_LOOKUP_TABLE: PNFT_TABLE,
        CC_BUYBACK_PROGRAM_HASH: "cd".repeat(32),
      }).pnftRuleSetRevision,
    ).toBe(8);
  });

  it("make the Bot watch the rule set's revision when it is given, and need the table with it", () => {
    expect(loadBotConfig(botEnv).pnftRuleSetRevision).toBeUndefined();
    expect(
      loadBotConfig({
        ...botEnv,
        PNFT_LOOKUP_TABLE: PNFT_TABLE,
        PNFT_REVIEWED_RULE_SET_REVISION: "2",
        CC_BUYBACK_PROGRAM_HASH: "ab".repeat(32),
      }).pnftRuleSetRevision,
    ).toBe(2);
    expect(
      problems(() => loadBotConfig({ ...botEnv, PNFT_REVIEWED_RULE_SET_REVISION: "2" })).join(),
    ).toContain("PNFT_LOOKUP_TABLE is required when PNFT_REVIEWED_RULE_SET_REVISION is set");
  });

  it("make the Bot check the cc_buyback it was tested against: a 64-digit hash, required with a table", () => {
    const hash = "ab".repeat(32);
    const on = { ...botEnv, PNFT_LOOKUP_TABLE: PNFT_TABLE, PNFT_REVIEWED_RULE_SET_REVISION: "2" };
    expect(loadBotConfig({ ...on, CC_BUYBACK_PROGRAM_HASH: hash }).ccBuybackHash).toBe(hash);
    expect(loadBotConfig({ ...on, CC_BUYBACK_PROGRAM_HASH: hash.toUpperCase() }).ccBuybackHash).toBe(hash);
    expect(problems(() => loadBotConfig(on)).join()).toContain(
      "CC_BUYBACK_PROGRAM_HASH is required when PNFT_LOOKUP_TABLE is set",
    );
    for (const wrong of ["abc", "zz".repeat(32), `0x${hash}`, "ab".repeat(31)]) {
      expect(
        problems(() => loadBotConfig({ ...on, CC_BUYBACK_PROGRAM_HASH: wrong })).join(),
        wrong,
      ).toContain("CC_BUYBACK_PROGRAM_HASH must be 64 hexadecimal digits");
    }
    expect(loadBotConfig(botEnv).ccBuybackHash).toBeUndefined();
  });

  it("start the Bot on the legacy-only settings the Attestor accepts: the table and the hash, no rule-set revision", () => {
    const legacyOnly = { PNFT_LOOKUP_TABLE: PNFT_TABLE, CC_BUYBACK_PROGRAM_HASH: "ab".repeat(32) };
    expect(loadAttestorConfig({ ...attestorEnv, ...legacyOnly, LEGACY_NFT_ENABLED: "on" }).legacyNft).toBe(
      true,
    );
    expect(loadBotConfig({ ...botEnv, ...legacyOnly })).toMatchObject({
      pnftLookupTable: PNFT_TABLE,
      ccBuybackHash: "ab".repeat(32),
      pnftRuleSetRevision: undefined,
    });
  });

  it("require our compressed table for compressed Draws, and the cc_buyback hash for a Bot that sends with it", () => {
    const hash = "ab".repeat(32);
    const on = { COMPRESSED_CARDS_ENABLED: "on", CC_BUYBACK_PROGRAM_HASH: hash };
    expect(() => loadAttestorConfig({ ...attestorEnv, ...on })).toThrow(
      /COMPRESSED_LOOKUP_TABLE is required when COMPRESSED_CARDS_ENABLED is on/,
    );
    expect(
      loadAttestorConfig({ ...attestorEnv, ...on, COMPRESSED_LOOKUP_TABLE: PNFT_TABLE })
        .compressedLookupTable,
    ).toBe(PNFT_TABLE);
    expect(loadBotConfig(botEnv).compressedLookupTable).toBeUndefined();
    expect(() => loadBotConfig({ ...botEnv, COMPRESSED_LOOKUP_TABLE: PNFT_TABLE })).toThrow(
      /CC_BUYBACK_PROGRAM_HASH is required when COMPRESSED_LOOKUP_TABLE is set/,
    );
    expect(
      loadBotConfig({ ...botEnv, COMPRESSED_LOOKUP_TABLE: PNFT_TABLE, CC_BUYBACK_PROGRAM_HASH: hash })
        .compressedLookupTable,
    ).toBe(PNFT_TABLE);
  });

  it("give the Bot an optional table of its own", () => {
    expect(loadBotConfig(botEnv).pnftLookupTable).toBeUndefined();
    expect(
      loadBotConfig({
        ...botEnv,
        PNFT_LOOKUP_TABLE: PNFT_TABLE,
        PNFT_REVIEWED_RULE_SET_REVISION: "2",
        CC_BUYBACK_PROGRAM_HASH: "ab".repeat(32),
      }).pnftLookupTable,
    ).toBe(PNFT_TABLE);
    expect(problems(() => loadBotConfig({ ...botEnv, PNFT_LOOKUP_TABLE: "nope" })).join()).toContain(
      "PNFT_LOOKUP_TABLE must be a Solana address",
    );
  });
});

describe("Settle Bot configuration", () => {
  it("reads a valid environment and fills the defaults", () => {
    expect(loadBotConfig(botEnv)).toMatchObject({
      botKeyFile: "/keys/bot.json",
      lookupTable: "Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs",
      discoveryIntervalSecs: 120,
      retryBaseSecs: 15,
      retryMaxSecs: 300,
      graceRetrySecs: 21_600,
      forfeitWhenUnknownAfterSecs: undefined,
      stateDir: "/var/lib/kasor/bot-state",
      emailSender: "logging",
      emailStoreDir: undefined,
      alertWebhookUrl: undefined,
    });
  });

  it("validates the timings and the webhook", () => {
    const found = problems(() =>
      loadBotConfig({
        ...botEnv,
        DISCOVERY_INTERVAL_SECS: "1",
        RETRY_BASE_SECS: "30",
        RETRY_MAX_SECS: "10",
        ALERT_WEBHOOK_URL: "not a url",
        LOOKUP_TABLE: "xyz",
      }),
    );
    const text = found.join("\n");
    for (const name of ["DISCOVERY_INTERVAL_SECS", "RETRY_MAX_SECS", "ALERT_WEBHOOK_URL", "LOOKUP_TABLE"]) {
      expect(text).toContain(name);
    }
  });

  it("accepts a webhook", () => {
    expect(loadBotConfig({ ...botEnv, ALERT_WEBHOOK_URL: "https://hooks.example/abc" }).alertWebhookUrl).toBe(
      "https://hooks.example/abc",
    );
  });
});

describe("bets that ride with their Draw (ticket 46)", () => {
  const creator = "BVrvVxpEEfYDNmHfNofvzJGUYxDZepzr1aefzdVEbRAn";
  const table = "9SNhC8YeUQsRB1tWnUDHkBu6hG4MjcuP7wPUZq5Y7NXp";

  it("are off without a market creator and a market table", () => {
    expect(loadAttestorConfig(attestorEnv).pm).toBeUndefined();
  });

  it("take our market creator and the table of its markets", () => {
    expect(loadAttestorConfig({ ...attestorEnv, PM_CREATOR: creator, PM_LOOKUP_TABLE: table }).pm).toEqual({
      creator,
      table,
    });
  });

  it("refuse one setting without the other", () => {
    expect(problems(() => loadAttestorConfig({ ...attestorEnv, PM_CREATOR: creator })).join()).toContain(
      "PM_LOOKUP_TABLE",
    );
    expect(problems(() => loadAttestorConfig({ ...attestorEnv, PM_LOOKUP_TABLE: table })).join()).toContain(
      "PM_CREATOR",
    );
  });
});
