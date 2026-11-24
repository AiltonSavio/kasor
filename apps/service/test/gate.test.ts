import { address } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { ConfigError } from "../src/env";
import { attestorGateFromEnv, describeGate } from "../src/gate";

const TREASURY = "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq";

describe("the gates from the environment, for every server that signs Draws", () => {
  it("reads the gates the way the HTTP wrapper does, with the email off", () => {
    const gate = attestorGateFromEnv({
      ALLOWED_PLAYERS: "4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w",
      CC_TREASURY_ACCOUNT: TREASURY,
    });
    expect(gate.allowedPlayers).toEqual([address("4f1Ze79zgkrfKP8r9ApcRg17QsR5TWo3gPwP6drAwc1w")]);
    expect(gate.allowance).toEqual({ treasury: TREASURY });
    expect(gate.emails).toBe("off");
    expect(describeGate(gate)).toEqual({
      allowedPlayers: "list of 1",
      allowanceCheck: TREASURY,
      email: "off",
    });
  });

  it("refuses to start with an email store configured, until the email is switched on", () => {
    expect(() =>
      attestorGateFromEnv({
        ALLOWED_PLAYERS: "*",
        CC_ALLOWANCE_CHECK: "off",
        EMAIL_STORE_DIR: "/var/lib/emails",
      }),
    ).toThrow(/EMAIL_STORE_DIR is set, but the email is not switched on/);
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
