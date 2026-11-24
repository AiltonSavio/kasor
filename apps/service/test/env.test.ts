import { CARD_MARGIN_PROGRAM_ADDRESS } from "@card-margin/sdk";
import { describe, expect, it } from "vitest";
import { ConfigError, loadAttestorConfig, loadBotConfig } from "../src/env";

const common = {
  RPC_URL: "https://api.devnet.solana.com",
  PROGRAM_ID: CARD_MARGIN_PROGRAM_ADDRESS,
  CC_API_BASE: "https://dev-gacha.collectorcrypt.com",
};
const attestorEnv = {
  ...common,
  CC_TREASURY_ACCOUNT: "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq",
  ATTESTOR_KEY_FILE: "/keys/attestor.json",
  LOOKUP_TABLE: "Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs",
};
const botEnv = {
  ...common,
  BOT_KEY_FILE: "/keys/bot.json",
  LOOKUP_TABLE: "Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs",
};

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

describe("Settle Bot configuration", () => {
  it("reads a valid environment and fills the defaults", () => {
    expect(loadBotConfig(botEnv)).toMatchObject({
      botKeyFile: "/keys/bot.json",
      lookupTable: "Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs",
      discoveryIntervalSecs: 120,
      retryBaseSecs: 15,
      retryMaxSecs: 300,
      graceRetrySecs: 21_600,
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
