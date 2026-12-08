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
    expect(gate.pnft).toBe("off");
    expect(describeGate(gate)).toEqual({
      allowedPlayers: "list of 1",
      allowanceCheck: TREASURY,
      email: "off",
      pnft: "off",
      legacy: "off",
      compressed: "off",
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
    expect(gate).toEqual({
      allowedPlayers: "everyone",
      allowance: "off",
      emails: "off",
      pnft: "off",
      legacy: "off",
      compressed: "off",
    });
    expect(describeGate(gate)).toEqual({
      allowedPlayers: "everyone",
      allowanceCheck: "off",
      email: "off",
      pnft: "off",
      legacy: "off",
      compressed: "off",
    });
  });

  it("switches programmable NFTs on only with the reviewed revision, and refuses a number that is not one", () => {
    const hash = "cd".repeat(32);
    const base = { ALLOWED_PLAYERS: "*", CC_ALLOWANCE_CHECK: "off", CC_BUYBACK_PROGRAM_HASH: hash };
    const gate = attestorGateFromEnv({ ...base, PNFT_REVIEWED_RULE_SET_REVISION: "2" });
    expect(gate.pnft).toEqual({ reviewedRuleSetRevision: 2, ccBuybackHash: hash });
    expect(describeGate(gate).pnft).toBe("rule set revision 2 reviewed");
    expect(attestorGateFromEnv({ ...base, PNFT_REVIEWED_RULE_SET_REVISION: "0" }).pnft).toEqual({
      reviewedRuleSetRevision: 0,
      ccBuybackHash: hash,
    });
    for (const bad of ["-1", "two", "2.5", "1000001"]) {
      expect(() => attestorGateFromEnv({ ...base, PNFT_REVIEWED_RULE_SET_REVISION: bad })).toThrow(
        /PNFT_REVIEWED_RULE_SET_REVISION/,
      );
    }
  });

  it("keeps legacy NFT Draws off unless LEGACY_NFT_ENABLED is on, and then only with the cc_buyback hash", () => {
    const hash = "cd".repeat(32);
    const base = { ALLOWED_PLAYERS: "*", CC_ALLOWANCE_CHECK: "off" };
    expect(attestorGateFromEnv(base).legacy).toBe("off");
    expect(attestorGateFromEnv({ ...base, LEGACY_NFT_ENABLED: "off" }).legacy).toBe("off");
    const on = attestorGateFromEnv({ ...base, LEGACY_NFT_ENABLED: "on", CC_BUYBACK_PROGRAM_HASH: hash });
    expect(on.legacy).toEqual({ ccBuybackHash: hash });
    expect(describeGate(on).legacy).toBe("on");
    expect(() => attestorGateFromEnv({ ...base, LEGACY_NFT_ENABLED: "on" })).toThrow(
      /CC_BUYBACK_PROGRAM_HASH is required/,
    );
    for (const bad of ["1", "true", "yes", "ON"]) {
      expect(() =>
        attestorGateFromEnv({ ...base, LEGACY_NFT_ENABLED: bad, CC_BUYBACK_PROGRAM_HASH: hash }),
      ).toThrow(/LEGACY_NFT_ENABLED must be on or off/);
    }
  });

  it("keeps compressed Card Draws off unless COMPRESSED_CARDS_ENABLED is on, and then only with the cc_buyback hash", () => {
    const hash = "cd".repeat(32);
    const base = { ALLOWED_PLAYERS: "*", CC_ALLOWANCE_CHECK: "off" };
    expect(attestorGateFromEnv(base).compressed).toBe("off");
    expect(attestorGateFromEnv({ ...base, COMPRESSED_CARDS_ENABLED: "off" }).compressed).toBe("off");
    const on = attestorGateFromEnv({
      ...base,
      COMPRESSED_CARDS_ENABLED: "on",
      CC_BUYBACK_PROGRAM_HASH: hash,
    });
    expect(on.compressed).toEqual({ ccBuybackHash: hash });
    expect(on.legacy).toBe("off");
    expect(describeGate(on).compressed).toBe("on");
    expect(() => attestorGateFromEnv({ ...base, COMPRESSED_CARDS_ENABLED: "on" })).toThrow(
      /CC_BUYBACK_PROGRAM_HASH is required when COMPRESSED_CARDS_ENABLED is on/,
    );
    for (const bad of ["1", "true", "ON"]) {
      expect(() =>
        attestorGateFromEnv({ ...base, COMPRESSED_CARDS_ENABLED: bad, CC_BUYBACK_PROGRAM_HASH: hash }),
      ).toThrow(/COMPRESSED_CARDS_ENABLED must be on or off/);
    }
  });

  it("fails closed, with a ConfigError, when the list is missing or the allowance has no treasury", () => {
    expect(() => attestorGateFromEnv({ CC_ALLOWANCE_CHECK: "off" })).toThrow(ConfigError);
    expect(() => attestorGateFromEnv({ ALLOWED_PLAYERS: "*" })).toThrow(/CC_TREASURY_ACCOUNT/);
    expect(() => attestorGateFromEnv({ ALLOWED_PLAYERS: "nope", CC_ALLOWANCE_CHECK: "off" })).toThrow(
      /ALLOWED_PLAYERS/,
    );
  });
});
