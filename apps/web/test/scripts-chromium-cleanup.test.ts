import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, describe, expect, it } from "vitest";

const helper = fileURLToPath(new URL("../scripts/cdp.mjs", import.meta.url));
const work = mkdtempSync(join(tmpdir(), "cleanup-test-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));
const NAME = `${basename(work)}-profile`;
const children: ChildProcess[] = [];
afterEach(() => {
  for (const child of children.splice(0)) child.kill("SIGKILL");
  try {
    execFileSync("pkill", ["-9", "-f", `user-data-dir=${join(tmpdir(), NAME)}-`]);
  } catch {}
  for (const left of readdirSync(tmpdir()).filter((f) => f.startsWith(`${NAME}-`))) {
    rmSync(join(tmpdir(), left), { recursive: true, force: true });
  }
});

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
  writeFileSync(dir + "/Default/Cache/" + (helper ? "h" : "b") + (n++ % 40), "x".repeat(1000));
}, 5);
// a stand-in nobody stopped (a test that failed half way) ends by itself
setTimeout(() => process.exit(0), 120000);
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

function run(then: string, options = "", env: Record<string, string> = {}) {
  const script = join(work, `run-${Math.random().toString(36).slice(2)}.mjs`);
  writeFileSync(
    script,
    `import { readdirSync } from "node:fs";
import { startChromium } from ${JSON.stringify(helper)};
let chromium;
try {
  chromium = await startChromium({ name: ${JSON.stringify(NAME)}, command: ${JSON.stringify(browser)}, ${options} });
  console.log(JSON.stringify({ profile: chromium.profile, pid: chromium.pid, cdpUrl: chromium.cdpUrl }));
} catch (e) {
  console.log(JSON.stringify({ refused: String(e.message) }));
  process.exit(3);
}
// both the browser and its helper are writing into the profile before anything is stopped
for (const end = Date.now() + 30000; Date.now() < end; ) {
  try {
    const files = readdirSync(chromium.profile + "/Default/Cache");
    if (files.some((f) => f.startsWith("h")) && files.some((f) => f.startsWith("b"))) break;
  } catch {}
  await new Promise((r) => setTimeout(r, 20));
}
console.log("WRITING");
${then}
`,
  );
  const child = spawn(process.execPath, [script], {
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, ...env },
  });
  children.push(child);
  let out = "";
  const waiting: (() => void)[] = [];
  child.stdout.on("data", (chunk) => {
    out += String(chunk);
    for (const look of waiting.splice(0)) look();
  });
  const line = (n: number) =>
    new Promise<string>((resolve) => {
      const look = () => {
        const lines = out.split("\n");
        if (lines.length > n + 1) resolve(lines[n] ?? "");
        else waiting.push(look);
      };
      look();
    });
  const answer = line(0).then(
    (first) => JSON.parse(first) as { profile: string; pid: number; cdpUrl: string; refused?: string },
  );
  const started = answer.then((a) => {
    if (a.refused) throw new Error(`the helper refused to start the browser: ${a.refused}`);
    return a;
  });
  const refused = answer.then((a) => a.refused);
  const writing = line(1);
  const ended = new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));
  started.catch(() => undefined);
  return { child, started, refused, writing, ended };
}
const leftovers = () => readdirSync(tmpdir()).filter((f) => f.startsWith(`${NAME}-`));
async function everyProcessOfThisRunIsGone() {
  for (const end = Date.now() + 60_000; Date.now() < end; ) {
    try {
      execFileSync("pgrep", ["-f", `user-data-dir=${join(tmpdir(), NAME)}-`]);
    } catch {
      return;
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("processes of this run's browsers are still there after 60 s");
}
const SLOW = 90_000;
async function profileAfterEveryProcessIsGone(pid: number, profile: string) {
  for (const end = Date.now() + 60_000; Date.now() < end; ) {
    try {
      process.kill(-pid, 0);
    } catch {
      return existsSync(profile);
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`processes of the browser (group ${pid}) are still there after 60 s`);
}

describe("a browser check leaves nothing behind in the temp folder", () => {
  it(
    "when it ends by itself: the browser is stopped and its profile is gone, though the browser was writing it",
    async () => {
      const { started, ended } = run("process.exit(0);");
      const { profile, pid } = await started;
      expect(profile.startsWith(join(tmpdir(), `${NAME}-`))).toBe(true);
      expect(await ended).toBe(0);
      expect(await profileAfterEveryProcessIsGone(pid, profile)).toBe(false);
    },
    SLOW,
  );

  it(
    "when a timeout ends it (SIGTERM): the same, and it exits with the signal's code",
    async () => {
      const { child, started, writing, ended } = run("setInterval(() => {}, 1000);");
      const { profile, pid } = await started;
      await writing;
      expect(readdirSync(join(profile, "Default", "Cache")).length).toBeGreaterThan(1);
      child.kill("SIGTERM");
      expect(await ended).toBe(143);
      expect(await profileAfterEveryProcessIsGone(pid, profile)).toBe(false);
    },
    SLOW,
  );

  it(
    "when a check stops the browser itself, and stopping twice is harmless",
    async () => {
      const { started, ended } = run(
        "chromium.stop(); chromium.stop(); await new Promise((r) => setTimeout(r, 200)); process.exit(0);",
      );
      const { profile, pid } = await started;
      expect(await ended).toBe(0);
      expect(await profileAfterEveryProcessIsGone(pid, profile)).toBe(false);
    },
    SLOW,
  );
});

describe("the address a check gets is the browser it launched", () => {
  it(
    "on a free port the browser picked itself, answered by that browser",
    async () => {
      const { started, ended } = run("process.exit(0);");
      const { cdpUrl, pid } = await started;
      const port = Number(new URL(cdpUrl).port);
      expect(port).toBeGreaterThan(1024);
      expect(cdpUrl).toBe(`http://127.0.0.1:${port}`);
      expect(pid).toBeGreaterThan(0);
      expect(await ended).toBe(0);
    },
    SLOW,
  );

  it(
    "another browser already on the asked port: refused, never attached to, and nothing is left behind",
    async () => {
      const other = createServer((_, res) =>
        res.end(JSON.stringify({ webSocketDebuggerUrl: "ws://127.0.0.1:1/devtools/browser/somebody-else" })),
      );
      await new Promise<void>((r) => other.listen(0, "127.0.0.1", r));
      const port = (other.address() as AddressInfo).port;
      try {
        const taken = run("", `port: ${port}, waitMs: 1500`);
        expect(await taken.refused).toMatch(/did not open DevTools/);
        expect(await taken.ended).toBe(3);
        const stale = run("", "", { FAKE_CLAIMS_PORT: String(port) });
        expect(await stale.refused).toMatch(/another browser/);
        expect(await stale.ended).toBe(3);
      } finally {
        other.close();
      }
      await everyProcessOfThisRunIsGone();
      expect(leftovers()).toEqual([]);
    },
    SLOW,
  );
});
