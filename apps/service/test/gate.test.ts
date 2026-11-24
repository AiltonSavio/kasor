import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { address } from "@solana/kit";
import { afterEach, describe, expect, it } from "vitest";
import { ConfigError } from "../src/env";
import { attestorGateFromEnv, describeGate } from "../src/gate";

const TREASURY = "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq";
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("the gates from the environment, for every server that signs Draws", () => {
  it("reads the three gates the way the HTTP wrapper does", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-gate-"));
    dirs.push(dir);
    const gate = attestorGateFromEnv({
      ALLOWED_PLAYERS: "4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w",
      CC_TREASURY_ACCOUNT: TREASURY,
      EMAIL_STORE_DIR: dir,
    });
    expect(gate.allowedPlayers).toEqual([address("4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w")]);
    expect(gate.allowance).toEqual({ treasury: TREASURY });
    expect(gate.emails).not.toBe("off");
    expect(describeGate(gate)).toEqual({
      allowedPlayers: "list of 1",
      allowanceCheck: TREASURY,
      email: "kept",
    });
  });

  it("says off for the allowance and the email only when they are off, and everyone only for a star", () => {
    const gate = attestorGateFromEnv({ ALLOWED_PLAYERS: "*", CC_ALLOWANCE_CHECK: "off" });
    expect(gate).toEqual({ allowedPlayers: "everyone", allowance: "off", emails: "off" });
    expect(describeGate(gate)).toEqual({ allowedPlayers: "everyone", allowanceCheck: "off", email: "off" });
  });

  it("fails closed, with a ConfigError, when the list is missing or the allowance has no treasury", () => {
    expect(() => attestorGateFromEnv({ CC_ALLOWANCE_CHECK: "off" })).toThrow(ConfigError);
    expect(() => attestorGateFromEnv({ ALLOWED_PLAYERS: "*" })).toThrow(/CC_TREASURY_ACCOUNT/);
    expect(() => attestorGateFromEnv({ ALLOWED_PLAYERS: "nope", CC_ALLOWANCE_CHECK: "off" })).toThrow(
      /ALLOWED_PLAYERS/,
    );
  });
});
