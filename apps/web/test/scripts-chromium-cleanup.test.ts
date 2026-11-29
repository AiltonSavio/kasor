// The browser checks start a Chromium with a throwaway profile under the temp folder, which is memory on the laptop. They
// used to delete the profile in the instant they asked the browser to quit, so the browser wrote it back, and a run ended
// by a signal (`timeout`) deleted nothing: on 2026-11-29 three scripts had left 69 profiles and 4.4 GB behind.
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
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
import { createServer } from "node:http";
const arg = (name) => process.argv.find((a) => a.startsWith(name + "="))?.slice(name.length + 1);
const dir = arg("--user-data-dir");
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
  // DevTools, as Chromium offers it: the port and the browser's own path in the profile, and the same path at /json/version
  const path = "/devtools/browser/" + process.pid;
  const server = createServer((req, res) => res.end(JSON.stringify({ webSocketDebuggerUrl: "ws://127.0.0.1:" + server.address().port + path })));
  const claim = process.env.FAKE_CLAIMS_PORT;
  server.on("error", () => undefined); // the port is taken: no DevTools, as with Chromium
  server.listen(Number(arg("--remote-debugging-port")), "127.0.0.1", () => {
    writeFileSync(dir + "/DevToolsActivePort", (claim ?? server.address().port) + "\\n" + path + "\\n");
  });
}
`,
);
chmodSync(browser, 0o755);

/**
 * Runs a script that starts the browser through the helper, prints what it got (or why it could not start), then does
 * `then`.
 */
function run(then: string, options = "", env: Record<string, string> = {}) {
  const script = join(work, `run-${Math.random().toString(36).slice(2)}.mjs`);
  writeFileSync(
    script,
    `import { startChromium } from ${JSON.stringify(helper)};
let chromium;
try {
  chromium = await startChromium({ name: "cleanup-test-profile", command: ${JSON.stringify(browser)}, ${options} });
  console.log(JSON.stringify({ profile: chromium.profile, pid: chromium.pid, cdpUrl: chromium.cdpUrl }));
} catch (e) {
  console.log(JSON.stringify({ refused: String(e.message) }));
  process.exit(3);
}
await new Promise((r) => setTimeout(r, 300));
${then}
`,
  );
  const child = spawn(process.execPath, [script], {
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, ...env },
  });
  const started = new Promise<{ profile: string; pid: number; cdpUrl: string; refused?: string }>(
    (resolve) => {
      child.stdout.once("data", (line) => resolve(JSON.parse(String(line))));
    },
  );
  const ended = new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));
  return { child, started, ended };
}
const leftovers = () => readdirSync(tmpdir()).filter((f) => f.startsWith("cleanup-test-profile-"));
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

describe("the address a check gets is the browser it launched", () => {
  it("on a free port the browser picked itself, answered by that browser", async () => {
    const { started, ended } = run("process.exit(0);");
    const { cdpUrl, pid } = await started;
    const port = Number(new URL(cdpUrl).port);
    expect(port).toBeGreaterThan(1024);
    expect(cdpUrl).toBe(`http://127.0.0.1:${port}`);
    expect(pid).toBeGreaterThan(0);
    expect(await ended).toBe(0);
  });

  it("another browser already on the asked port: refused, never attached to, and nothing is left behind", async () => {
    // somebody else's browser: it answers DevTools questions on its own port
    const other = createServer((_, res) =>
      res.end(JSON.stringify({ webSocketDebuggerUrl: "ws://127.0.0.1:1/devtools/browser/somebody-else" })),
    );
    await new Promise<void>((r) => other.listen(0, "127.0.0.1", r));
    const port = (other.address() as AddressInfo).port;
    try {
      // 1. our browser cannot take the port, so it offers no DevTools
      const taken = run("", `port: ${port}, waitMs: 1500`);
      expect((await taken.started).refused).toMatch(/did not open DevTools/);
      expect(await taken.ended).toBe(3);
      // 2. a profile that names that port (a stale file, a race): the browser answering there is not ours
      const stale = run("", "waitMs: 1500", { FAKE_CLAIMS_PORT: String(port) });
      expect((await stale.started).refused).toMatch(/another browser/);
      expect(await stale.ended).toBe(3);
    } finally {
      other.close();
    }
    await settle();
    expect(leftovers()).toEqual([]);
  });
});
