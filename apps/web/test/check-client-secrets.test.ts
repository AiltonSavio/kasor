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

describe("the client bundle check for the CoinGecko keys", () => {
  const KEYS = ["CG-pro-key-value-111", "CG-demo-key-value-111"];

  it("passes chunks that only ask Kasor's own verdicts route", () => {
    expect(findSecrets(bundle({ "a.js": 'fetch("/api/tokens/verdicts?wallet=")' }), UPSTREAM, KEYS)).toEqual(
      [],
    );
  });

  it("fails a chunk with either key's variable name, CoinGecko's key header or either key", () => {
    for (const source of [
      "process.env.COINGECKO_PRO_API_KEY",
      "process.env.COINGECKO_DEMO_API_KEY",
      'h={"x-cg-pro-api-key":k}',
      'h={"x-cg-demo-api-key":k}',
      'k="CG-pro-key-value-111"',
      'k="CG-demo-key-value-111"',
    ])
      expect(findSecrets(bundle({ "bad.js": source }), UPSTREAM, KEYS), source).not.toEqual([]);
  });

  it("names the chunk and never the key", () => {
    const found = findSecrets(bundle({ "bad.js": 'k="CG-demo-key-value-111"' }), undefined, KEYS);
    expect(found.map((f) => f.what)).toEqual(["a CoinGecko key"]);
    expect(JSON.stringify(found)).not.toContain("CG-demo-key-value-111");
  });
});

describe("the client bundle check for the partner key", () => {
  const PARTNER = "pk-partner-value-222";

  it("fails a chunk with the key's variable name, the vault's key header or the key", () => {
    for (const source of [
      "process.env.CC_PARTNER_KEY",
      "process.env.CC_PARTNER_KEY_FILE",
      'h={"x-api-key":k}',
      'k="pk-partner-value-222"',
    ])
      expect(findSecrets(bundle({ "bad.js": source }), undefined, [], PARTNER), source).not.toEqual([]);
  });

  it("names the chunk and never the key", () => {
    const found = findSecrets(bundle({ "bad.js": 'k="pk-partner-value-222"' }), undefined, [], PARTNER);
    expect(found.map((f) => f.what)).toEqual(["the partner key"]);
    expect(JSON.stringify(found)).not.toContain(PARTNER);
  });
});
