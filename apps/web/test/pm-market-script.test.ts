// Ticket 46: bets are one approval or none, so a market whose addresses are not in our market table refuses every bet. The
// operator's create therefore adds the market to the table in the same run, and refuses to start without the table's address.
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
