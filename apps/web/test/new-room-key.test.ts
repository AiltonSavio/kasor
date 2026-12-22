import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadSigner } from "@kasor/service";
import { afterEach, expect, it } from "vitest";

const script = readFileSync(resolve(import.meta.dirname, "../../../scripts/deploy/new-room-key.mjs"), "utf8");
const dir = mkdtempSync(join(tmpdir(), "room-key-"));
const file = join(dir, "room-server.json");
afterEach(() => rmSync(file, { force: true }));

it("creates one private key, prints its address alone, and never replaces a key", async () => {
  const run = () => spawnSync("node", ["-", file], { input: script, encoding: "utf8" });
  const made = run();
  expect(made.status).toBe(0);
  const saved = readFileSync(file, "utf8");
  expect(made.stdout.trim()).toBe((await loadSigner(file)).signer.address);
  expect(made.stdout + made.stderr).not.toContain(JSON.parse(saved).slice(0, 8).join(","));
  expect(statSync(file).mode & 0o777).toBe(0o600);
  const again = run();
  expect(again.status).not.toBe(0);
  expect(readFileSync(file, "utf8")).toBe(saved);
});
it("needs a full path", () => {
  expect(() => execFileSync("node", ["-", "key.json"], { input: script, stdio: "pipe" })).toThrow();
});
