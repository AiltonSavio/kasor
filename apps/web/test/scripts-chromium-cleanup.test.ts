// The browser checks start a Chromium with a throwaway profile under the temp folder, which is memory on the laptop. They
// used to delete the profile in the instant they asked the browser to quit, so the browser wrote it back, and a run ended
// by a signal (`timeout`) deleted nothing: on 2026-11-29 three scripts had left 69 profiles and 4.4 GB behind.
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const helper = fileURLToPath(new URL("../scripts/cdp.mjs", import.meta.url));
const work = mkdtempSync(join(tmpdir(), "cleanup-test-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

// Stands in for Chromium: it writes into the profile it is given, and so does a helper process it starts. Asked to quit, it
// goes on writing for a moment (a browser saves its profile on the way out); the helper notices only later that the
// browser is gone and writes until then (Chromium's network process did exactly that: it put its state back into a
// profile that had just been deleted).
const browser = join(work, "browser.mjs");
writeFileSync(
  browser,
  `#!/usr/bin/env node
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
const dir = process.argv.find((a) => a.startsWith("--user-data-dir=")).slice(16);
const helper = process.argv.includes("--type=utility");
let n = 0;
setInterval(() => {
  mkdirSync(dir + "/Default/Cache", { recursive: true });
  writeFileSync(dir + "/Default/Cache/" + (helper ? "h" : "b") + n++, "x".repeat(1000));
}, 5);
if (helper) {
  const parent = process.ppid;
  setInterval(() => { if (process.ppid !== parent) setTimeout(() => process.exit(0), 250); }, 20);
} else {
  spawn(process.argv[1], ["--type=utility", "--user-data-dir=" + dir], { stdio: "ignore" });
  process.on("SIGTERM", () => setTimeout(() => process.exit(0), 150));
}
`,
);
chmodSync(browser, 0o755);

/** Runs a script that starts the browser through the helper, prints its profile and pid, then does `then`. */
function run(then: string) {
  const script = join(work, `run-${Math.random().toString(36).slice(2)}.mjs`);
  writeFileSync(
    script,
    `import { startChromium } from ${JSON.stringify(helper)};
const chromium = startChromium({ port: 9, name: "cleanup-test-profile", command: ${JSON.stringify(browser)} });
console.log(JSON.stringify({ profile: chromium.profile, pid: chromium.pid }));
await new Promise((r) => setTimeout(r, 300));
${then}
`,
  );
  const child = spawn(process.execPath, [script], { stdio: ["ignore", "pipe", "inherit"] });
  const started = new Promise<{ profile: string; pid: number }>((resolve) => {
    child.stdout.once("data", (line) => resolve(JSON.parse(String(line))));
  });
  const ended = new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));
  return { child, started, ended };
}
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const settle = () => new Promise((r) => setTimeout(r, 600));

describe("a browser check leaves nothing behind in the temp folder", () => {
  it("when it ends by itself: the browser is stopped and its profile is gone, though the browser was writing it", async () => {
    const { started, ended } = run("process.exit(0);");
    const { profile, pid } = await started;
    expect(profile.startsWith(join(tmpdir(), "cleanup-test-profile-"))).toBe(true);
    expect(await ended).toBe(0);
    await settle();
    expect(alive(pid)).toBe(false);
    expect(existsSync(profile)).toBe(false);
  });

  it("when a timeout ends it (SIGTERM): the same, and it exits with the signal's code", async () => {
    const { child, started, ended } = run("setInterval(() => {}, 1000);");
    const { profile, pid } = await started;
    await settle();
    expect(readdirSync(profile).length).toBeGreaterThan(0);
    child.kill("SIGTERM");
    expect(await ended).toBe(143);
    await settle();
    expect(alive(pid)).toBe(false);
    expect(existsSync(profile)).toBe(false);
  });

  it("when a check stops the browser itself, and stopping twice is harmless", async () => {
    const { started, ended } = run(
      "chromium.stop(); chromium.stop(); await new Promise((r) => setTimeout(r, 200)); process.exit(0);",
    );
    const { profile, pid } = await started;
    expect(await ended).toBe(0);
    await settle();
    expect(alive(pid)).toBe(false);
    expect(existsSync(profile)).toBe(false);
  });
});
