import { describe, expect, it } from "vitest";
import { keySource } from "../src/server/serverKey";

describe("where a server key comes from", () => {
  it("is the secret when the secret is set", () => {
    expect(keySource({ ATTESTOR_KEY: "[1]" }, "ATTESTOR_KEY")).toEqual({
      kind: "secret",
      name: "ATTESTOR_KEY",
      value: "[1]",
    });
  });

  it("is the key file when only the file is named", () => {
    expect(keySource({ DRIP_FUNDER_KEY_FILE: "/keys/funder.json" }, "DRIP_FUNDER_KEY")).toEqual({
      kind: "file",
      path: "/keys/funder.json",
    });
  });

  it("is the secret when both are set, so a host with no disk never reads a path", () => {
    expect(
      keySource({ ATTESTOR_KEY: "[1]", ATTESTOR_KEY_FILE: "/keys/attestor.json" }, "ATTESTOR_KEY")?.kind,
    ).toBe("secret");
  });

  it("is nothing when neither is set", () => {
    expect(keySource({}, "ATTESTOR_KEY")).toBeUndefined();
    expect(keySource({ ATTESTOR_KEY: "", ATTESTOR_KEY_FILE: "" }, "ATTESTOR_KEY")).toBeUndefined();
  });
});
