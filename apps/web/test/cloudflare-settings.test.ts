import { spawnSync } from "node:child_process";
import { mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findValues, settingNames, workerSecrets } from "../scripts/cloudflare-settings.mjs";

const KEY = JSON.stringify(Array.from({ length: 64 }, (_, i) => i));
const dir = () => mkdtempSync(join(tmpdir(), "cf-settings-"));

describe("a server's settings file, read for the Worker", () => {
  it("names every setting the file sets, comments and blank lines aside", () => {
    const file = join(dir(), "settings.env");
    writeFileSync(
      file,
      "# the Attestor\nexport ALLOWED_PLAYERS='*'\n\nRPC_UPSTREAM_URL=https://rpc.test/?api-key=k # c\n",
    );
    expect(settingNames(file)).toEqual(["ALLOWED_PLAYERS", "RPC_UPSTREAM_URL"]);
  });

  it("turns each key file into the secret that holds its contents", () => {
    const keyFile = join(dir(), "attestor.json");
    writeFileSync(keyFile, `${KEY}\n`);
    const { secrets, left } = workerSecrets(
      ["ATTESTOR_KEY_FILE", "DRIP_FUNDER_KEY_FILE", "ALLOWED_PLAYERS"],
      { ATTESTOR_KEY_FILE: keyFile, DRIP_FUNDER_KEY_FILE: keyFile, ALLOWED_PLAYERS: "*" },
      "devnet",
    );
    expect(secrets).toEqual({ ATTESTOR_KEY: KEY, DRIP_FUNDER_KEY: KEY, ALLOWED_PLAYERS: "*" });
    expect(left).toEqual([]);
  });

  it("refuses a key file that is not a key, naming the file and not its contents", () => {
    const keyFile = join(dir(), "attestor.json");
    writeFileSync(keyFile, "[1,2,3]");
    expect(() => workerSecrets(["ATTESTOR_KEY_FILE"], { ATTESTOR_KEY_FILE: keyFile }, "devnet")).toThrow(
      `${keyFile} is not a JSON array of 64 bytes`,
    );
  });

  it("leaves out what only the Node server uses, what the build inlines, and what is unset", () => {
    const { secrets, left } = workerSecrets(
      [
        "PURCHASE_DB_FILE",
        "REFERRAL_DB_FILE",
        "DRIP_STATE_FILE",
        "PACK_SPLIT_SERVER_KEY_FILE",
        "PACK_SPLIT_RECORDS_FILE",
        "PACK_SPLIT_LOOKUP_TABLE",
        "PACK_SPLIT_PAGES",
        "NEXT_PUBLIC_NETWORK",
        "PNFT_LOOKUP_TABLE",
        "ALERT_WEBHOOK_URL",
      ],
      {
        PURCHASE_DB_FILE: "/x.sqlite",
        PACK_SPLIT_SERVER_KEY_FILE: "/k.json",
        PACK_SPLIT_PAGES: "mint",
        PNFT_LOOKUP_TABLE: "T",
        NEXT_PUBLIC_NETWORK: "devnet",
      },
      "devnet",
    );
    expect(secrets).toEqual({ PNFT_LOOKUP_TABLE: "T" });
    expect(left).toEqual([
      "PURCHASE_DB_FILE",
      "REFERRAL_DB_FILE",
      "DRIP_STATE_FILE",
      "PACK_SPLIT_SERVER_KEY_FILE",
      "PACK_SPLIT_RECORDS_FILE",
      "PACK_SPLIT_LOOKUP_TABLE",
      "PACK_SPLIT_PAGES",
      "NEXT_PUBLIC_NETWORK",
      "ALERT_WEBHOOK_URL",
    ]);
  });

  it("turns the partner key file into the secret CC_PARTNER_KEY, its text without the line end", () => {
    const keyFile = join(dir(), "partner.key");
    writeFileSync(keyFile, "pk-partner-value-333\n");
    const { secrets } = workerSecrets(["CC_PARTNER_KEY_FILE"], { CC_PARTNER_KEY_FILE: keyFile }, "mainnet");
    expect(secrets).toEqual({ CC_PARTNER_KEY: "pk-partner-value-333" });
  });

  it("refuses an empty partner key file, naming the file", () => {
    const keyFile = join(dir(), "partner.key");
    writeFileSync(keyFile, "\n");
    expect(() => workerSecrets(["CC_PARTNER_KEY_FILE"], { CC_PARTNER_KEY_FILE: keyFile }, "mainnet")).toThrow(
      `${keyFile} is empty`,
    );
  });

  it("gives the mainnet Worker no drip funder", () => {
    const keyFile = join(dir(), "funder.json");
    writeFileSync(keyFile, KEY);
    const { secrets, left } = workerSecrets(
      ["DRIP_FUNDER_KEY_FILE"],
      { DRIP_FUNDER_KEY_FILE: keyFile },
      "mainnet",
    );
    expect(secrets).toEqual({});
    expect(left).toEqual(["DRIP_FUNDER_KEY_FILE"]);
  });
});

describe("the search of a build for a secret", () => {
  it("finds a key however its bytes are written and a URL that carries a key, not a public address or a bare host", () => {
    const out = dir();
    writeFileSync(
      join(out, "a.js"),
      `const k=new Uint8Array([${Array.from({ length: 64 }, (_, i) => i).join(", ")}])`,
    );
    writeFileSync(join(out, "b.js"), 'fetch("https://rpc.test/?api-key=abcdef123456")');
    writeFileSync(join(out, "d.js"), 'const publicEndpoint = "https://rpc.test"');
    writeFileSync(join(out, "c.js"), 'const treasury = "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq"');
    const found = findValues([out], {
      ATTESTOR_KEY: KEY,
      RPC_UPSTREAM_URL: "https://rpc.test/?api-key=abcdef123456",
      ALLOWED_PLAYERS: "*",
      CC_TREASURY_ACCOUNT: "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq",
      MAINNET_RPC_URL: "https://rpc.test",
    });
    expect(found).toEqual([
      { name: "ATTESTOR_KEY", file: join(out, "a.js") },
      { name: "RPC_UPSTREAM_URL", file: join(out, "b.js") },
    ]);
  });

  it("finds the partner key", () => {
    const out = dir();
    writeFileSync(join(out, "e.js"), 'h={"x-api-key":"pk-partner-value-333"}');
    expect(findValues([out], { CC_PARTNER_KEY: "pk-partner-value-333" })).toEqual([
      { name: "CC_PARTNER_KEY", file: join(out, "e.js") },
    ]);
  });

  it("searches a build that holds a link to a file that is not there, and still finds a key beside it", () => {
    const d = dir();
    symlinkSync(join(d, "absent-optional-package"), join(d, "sharp-link"));
    writeFileSync(join(d, "chunk.js"), "const k = 'sk-value-0123456789abcdef';");
    expect(findValues([d], { A_KEY: "sk-value-0123456789abcdef" }).map((f) => f.name)).toEqual(["A_KEY"]);
  });

  it("never makes a bot's token a Worker secret, yet searches every build for it", () => {
    const telegram = `123456789:${"T".repeat(35)}`;
    const discord = `${"M".repeat(26)}.Gabcde.${"x".repeat(38)}`;
    const { secrets, left, originOnly } = workerSecrets(
      ["TELEGRAM_BOT", "TELEGRAM_BOT_TOKEN", "DISCORD_BOT_TOKEN", "ALLOWED_PLAYERS"],
      { TELEGRAM_BOT: "on", TELEGRAM_BOT_TOKEN: telegram, DISCORD_BOT_TOKEN: discord, ALLOWED_PLAYERS: "*" },
      "devnet",
    );
    expect(secrets).toEqual({ ALLOWED_PLAYERS: "*" });
    expect(left).toEqual(["TELEGRAM_BOT", "TELEGRAM_BOT_TOKEN", "DISCORD_BOT_TOKEN"]);
    const out = dir();
    writeFileSync(join(out, "chunk.js"), `const t = "${discord}";`);
    expect(findValues([out], { ...secrets, ...originOnly })).toEqual([
      { name: "DISCORD_BOT_TOKEN", file: join(out, "chunk.js") },
    ]);
  });

  it("refuses to set a Worker's secrets from a file that holds a bot's token, before calling Wrangler", () => {
    const file = join(dir(), "settings.env");
    writeFileSync(file, `ALLOWED_PLAYERS=*\nTELEGRAM_BOT_TOKEN=123456789:${"T".repeat(35)}\n`);
    const put = spawnSync(process.execPath, ["scripts/cloudflare-settings.mjs", "put", "beta", file], {
      env: {
        ...process.env,
        ALLOWED_PLAYERS: "*",
        TELEGRAM_BOT_TOKEN: `123456789:${"T".repeat(35)}`,
        WRANGLER_BIN: "/bin/false",
      },
      encoding: "utf8",
    });
    expect(put.status).toBe(2);
    expect(put.stderr).toContain("TELEGRAM_BOT_TOKEN belongs to the origin");
    expect(put.stderr + put.stdout).not.toContain("T".repeat(35));
  });
});
