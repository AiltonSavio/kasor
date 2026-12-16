import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { demoWalletSeed } from "../scripts/cdp.mjs";

const SEED = Array.from({ length: 32 }, (_, i) => i + 1);
const file = (bytes: unknown) => {
  const path = join(mkdtempSync(join(tmpdir(), "demo-seed-")), "key.json");
  writeFileSync(path, JSON.stringify(bytes));
  return path;
};

it("signs a browser script in with a Solana keypair file's seed, or a bare seed, as the demo wallet stores it", () => {
  const keypair = [...SEED, ...Array.from({ length: 32 }, () => 200)];
  expect(demoWalletSeed(file(keypair))).toBe(JSON.stringify(SEED));
  expect(demoWalletSeed(file(SEED))).toBe(JSON.stringify(SEED));
  expect(() => demoWalletSeed(file([1, 2, 3]))).toThrow("holds no key");
});
