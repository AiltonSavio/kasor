import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { KeyFileError, loadSigner, signerFromJson } from "../src/keys";

async function keyBytes(): Promise<number[]> {
  const pair = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair;
  const secret = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey)).slice(-32);
  const pub = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  return [...secret, ...pub];
}

describe("a signer from a secret", () => {
  it("is the signer the same bytes give from a key file", async () => {
    const bytes = await keyBytes();
    const file = join(mkdtempSync(join(tmpdir(), "keys-")), "key.json");
    writeFileSync(file, JSON.stringify(bytes), { mode: 0o600 });
    const fromSecret = await signerFromJson(JSON.stringify(bytes), "ATTESTOR_KEY");
    expect(fromSecret.address).toBe((await loadSigner(file)).signer.address);
  });

  it("names the setting, and never the value, when the secret is not a key", async () => {
    for (const bad of ["not json", "[1,2,3]", JSON.stringify(Array(64).fill(256)), '"abc"']) {
      const error = await signerFromJson(bad, "ATTESTOR_KEY").catch((e) => e);
      expect(error).toBeInstanceOf(KeyFileError);
      expect(error.message).toBe("ATTESTOR_KEY is not a JSON array of 64 bytes");
    }
  });
});
