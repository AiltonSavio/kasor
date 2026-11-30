import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findSecrets } from "../scripts/check-client-secrets.mjs";

const UPSTREAM = "https://rpc.provider.example/?api-key=abc-123-key";

function bundle(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "secrets-"));
  mkdirSync(join(dir, "chunks"));
  for (const [name, source] of Object.entries(files)) writeFileSync(join(dir, "chunks", name), source);
  return dir;
}

describe("the client bundle check for the RPC key", () => {
  it("passes chunks that only name the proxy's path", () => {
    expect(findSecrets(bundle({ "a.js": 'fetch("/api/rpc")' }), UPSTREAM)).toEqual([]);
  });

  it("fails a chunk with the text api-key, the variable's name, the URL, its key or its host", () => {
    for (const source of [
      'x="?api-key="',
      "process.env.RPC_UPSTREAM_URL",
      `u="${UPSTREAM}"`,
      'k="abc-123-key"',
      'h="rpc.provider.example"',
    ])
      expect(findSecrets(bundle({ "bad.js": source }), UPSTREAM), source).not.toEqual([]);
  });

  it("names the chunk and never the value", () => {
    const dir = bundle({ "bad.js": `u="${UPSTREAM}"` });
    expect(JSON.stringify(findSecrets(dir, UPSTREAM))).not.toContain("abc-123-key");
    expect(findSecrets(dir, UPSTREAM)[0]?.file).toBe(join(dir, "chunks", "bad.js"));
  });
});
