import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const run = (env: Record<string, string>) =>
  spawnSync("node", ["scripts/pm-market.cjs", "devnet", "create", "12", "25", "Will it rain?"], {
    env: { PATH: process.env.PATH ?? "", NODE_ENV: "test", ...env },
    encoding: "utf8",
  });

describe("creating a market", () => {
  it("refuses to start, before reaching the network, without the market table to add it to", () => {
    const out = run({});
    expect(out.status).toBe(1);
    expect(out.stderr).toContain("PM_LOOKUP_TABLE");
    expect(out.stderr).not.toContain("Wrong RPC cluster");
  });
});

describe("the command that adds a new market to the table", () => {
  it("runs from apps/service with the creator's key as an absolute path, whatever folder the operator named it from", async () => {
    const { createRequire } = await import("node:module");
    const path = await import("node:path");
    const { tableCommand } = createRequire(import.meta.url)("../scripts/pm-market.cjs");
    const command = tableCommand("devnet", "MARKET", "keys/creator.json", "https://api.devnet.solana.com");
    expect(command.args).toEqual(["-s", "pm-lookup-table", "devnet", "add", "MARKET", "--send"]);
    expect(command.cwd).toBe(path.resolve(__dirname, "../../service"));
    expect(command.env.PM_CREATOR_KEY).toBe(path.resolve("keys/creator.json"));
    expect(command.env.RPC_URL).toBe("https://api.devnet.solana.com");
  });
});

describe("answering a market by hand from the operator script", () => {
  // Starts pnpm and tsx, which compile the script and load Solana's libraries before it can refuse: slow beside other test runs.
  it("refuses --manual without the official page's evidence, before reaching the network", {
    timeout: 90_000,
  }, () => {
    const out = spawnSync(
      "pnpm",
      ["exec", "tsx", "scripts/pm-operator.ts", "devnet", "resolve", "MARKET", "--manual", "no"],
      { env: { PATH: process.env.PATH ?? "", NODE_ENV: "test" }, encoding: "utf8", timeout: 80_000 },
    );
    expect(out.status).toBe(1);
    expect(out.stderr).toContain('--evidence "<https url> <what it shows>"');
    expect(out.stderr).not.toContain("PM_CREATOR_KEY_FILE");
  });
});
