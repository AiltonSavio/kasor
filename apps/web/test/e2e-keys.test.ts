import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { removeKeyFile, saveKeyFile } from "../scripts/e2e-keys";

const seed = Uint8Array.from({ length: 32 }, (_, i) => i);
const pub = Uint8Array.from({ length: 32 }, (_, i) => 100 + i);

describe("the end-to-end script's wallet key file", () => {
  it("saves the fresh wallet's 64-byte key (seed then public key), readable only by its owner, named by address", () => {
    const dir = mkdtempSync(join(tmpdir(), "e2e-"));
    const path = saveKeyFile(dir, "Addr1111111111111111111111111111111111111111", seed, pub);
    expect(path).toBe(join(dir, "Addr1111111111111111111111111111111111111111.json"));
    const bytes = JSON.parse(readFileSync(path, "utf8")) as number[];
    expect(bytes).toHaveLength(64);
    expect(bytes.slice(0, 32)).toEqual(Array.from(seed));
    expect(bytes.slice(32)).toEqual(Array.from(pub));
    expect(statSync(path).mode & 0o077).toBe(0);
  });

  it("is written before anything else happens, so a run that dies keeps it", () => {
    const dir = mkdtempSync(join(tmpdir(), "e2e-"));
    const path = saveKeyFile(dir, "Addr2", seed, pub);
    expect(existsSync(path)).toBe(true);
  });

  it("is removed when the run finishes clean, and kept when it did not or a Loan is left open", () => {
    const dir = mkdtempSync(join(tmpdir(), "e2e-"));
    const clean = saveKeyFile(dir, "Clean", seed, pub);
    expect(removeKeyFile(clean, { keep: false })).toBe("removed");
    expect(existsSync(clean)).toBe(false);
    const failed = saveKeyFile(dir, "Failed", seed, pub);
    expect(removeKeyFile(failed, { keep: true })).toBe("kept");
    expect(existsSync(failed)).toBe(true);
  });
});
