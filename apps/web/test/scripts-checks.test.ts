import { readdirSync, readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import biome from "../biome.json";
import { connectDemoWallet, fundDemoWallet, reporter, requireBaseUrl } from "../scripts/cdp.mjs";
import project from "../tsconfig.json";

const unchecked: string[] = [];

it("includes web scripts in lint and the existing TypeScript project", () => {
  expect(biome.files.includes).toContain("scripts/**");
  expect(project.compilerOptions.allowJs).toBe(true);
  expect(project.include).toContain("scripts/**/*.mjs");
});

it("checks every module except the named exceptions", () => {
  const dir = new URL("../scripts/", import.meta.url);
  const modules = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((name) =>
    name.endsWith(".mjs"),
  );
  const skipped = [];
  for (const name of modules.sort()) {
    const source = readFileSync(new URL(name, dir), "utf8");
    if (source.startsWith("// @ts-nocheck\n")) skipped.push(name);
    else expect(source.split("\n")[0], name).toBe("// @ts-check");
    expect(source.slice(source.indexOf("\n")), name).not.toMatch(/@ts-nocheck/);
  }
  expect(skipped).toEqual(unchecked);
});

it("requires an explicit server before taking a drip or spending funds", () => {
  for (const value of [undefined, "", "  ", "not a server"])
    expect(() => requireBaseUrl(value)).toThrow(/BASE_URL/);
  expect(requireBaseUrl("http://localhost:3145")).toBe("http://localhost:3145");
});

it("waits for the chosen demo wallet and its successful drip before continuing", async () => {
  const calls: string[] = [];
  const tab = {
    button: (label: string) => JSON.stringify(label),
    js: async (expression: string) => calls.push(expression),
    waitFor: async (expression: string) => {
      calls.push(expression);
      return true;
    },
  };
  await connectDemoWallet(tab);
  expect(calls).toEqual([
    'Boolean("Connect wallet")',
    '("Connect wallet").click()',
    'Boolean("Try with a demo wallet")',
    '("Try with a demo wallet").click()',
    expect.stringMatching(/account-menu.*\/api\/drip.*200/),
  ]);
  calls.length = 0;
  await fundDemoWallet(tab, async (expression, ms) => {
    calls.push(`${expression} ${ms ?? "default"}`);
  });
  expect(calls).toEqual([
    '"Try with a demo wallet" default',
    '("Try with a demo wallet").click()',
    "window.dripped === 200 120000",
  ]);
});

it("counts failures independently for each run and accepts both argument orders", () => {
  using output = vi.spyOn(console, "log").mockImplementation(() => {});
  const first = reporter();
  const second = reporter("failure");
  first.named("loaded", true);
  first.check(false, "missing");
  expect(output.mock.calls).toEqual([["PASS  loaded"], ["FAIL  missing"]]);
  expect(first.failed).toBe(1);
  expect(second.failed).toBe(0);
});

const scriptsDir = new URL("../scripts/", import.meta.url);
const readScript = (name: string) => readFileSync(new URL(name, scriptsDir), "utf8");
const funded = [
  "check-checkout-demo.mjs",
  "check-community-journey.ts",
  "check-dialogs.mjs",
  "check-pack-split.sh",
  "check-ribbon-after-rip.mjs",
  "check-rip-again.mjs",
  "check-sell-stays-busy.mjs",
  "check-server-settle.ts",
  "check-tab-return.mjs",
  "check-token-community.mjs",
  "check-token-keep.mjs",
  "check-token-rip-in-place.mjs",
  "check-token-sale.mjs",
  "check-worker.mjs",
  "measure-loads.mjs",
  "profile-rip.mjs",
  "record-returning-cards.mjs",
];

it.each(funded)("%s checks its server before starting a funded journey", (name) => {
  const source = readScript(name).replace(/^\s*(?:\/\/|#).*$/gm, "");
  const firstAction = source.search(
    /\bagent-browser\b|\b(?:startChromium|openTab|attachTab|phoneTab|fetch|send|sendTransaction|connectDemoWallet|fundDemoWallet|post)\s*\(/,
  );
  expect(firstAction).toBeGreaterThan(-1);
  const before = source.slice(0, firstAction);
  if (name.endsWith(".sh")) expect(before).toMatch(/\$\{BASE_URL:\?\}/);
  else expect(before).toContain("requireBaseUrl(process.env.BASE_URL)");
});

it("includes every caller of the demo funding helpers", () => {
  for (const name of readdirSync(scriptsDir, { recursive: true, encoding: "utf8" })) {
    if (name === "cdp.mjs" || !/\.[cm]?[jt]s$/.test(name)) continue;
    if (/\b(?:connectDemoWallet|fundDemoWallet)\b/.test(readScript(name))) expect(funded).toContain(name);
  }
});

it("keeps local defaults only for the non-spending modes", () => {
  const dialogs = readScript("check-dialogs.mjs");
  expect(dialogs).toMatch(
    /process\.env\.WITH_WALLET\s*\?\s*requireBaseUrl\(process\.env\.BASE_URL\)\s*:\s*\(?process\.env\.BASE_URL \?\? "http:\/\/localhost:3112"/,
  );
  const community = readScript("check-token-community.mjs");
  expect(community).toContain('const buy = process.env.BUY_DEVNET === "1"');
  expect(community).toMatch(
    /buy\s*\?\s*requireBaseUrl\(process\.env\.BASE_URL\)\s*:\s*\(?process\.env\.BASE_URL \?\? "http:\/\/localhost:3196"/,
  );
});

it("keeps the Worker's missing address usage error", () => {
  expect(readScript("check-worker.mjs")).toMatch(
    /console\.error\("set BASE_URL to the Worker's address"\);\s*process\.exit\(2\)/,
  );
});

it("selects the in-process split runner when no server is named", () => {
  const source = readScript("pack-split-devnet.ts");
  expect(source).toContain("const baseUrl = process.env.BASE_URL;");
  expect(source).not.toContain("--in-process");
});

it("requires the wordmark when measuring a creator header", () => {
  const expression = readScript("check-creator-entry.mjs").match(/const measure = ([\s\S]+?\n {2}});/);
  if (!expression) throw new Error("Missing creator measurement");
  const measure = new Function("document", "getComputedStyle", `return (${expression[1]})()`);
  const header = { getBoundingClientRect: () => ({ left: 0, width: 390 }) };
  const page = {
    querySelector: (selector: string) => (selector === ".site-header" ? header : null),
    querySelectorAll: () => [],
  };
  expect(() => measure(page, () => ({}))).toThrow(/wordmark/);
});

it("limits both checkout demo hosts before launch and approves the sale before checking the return", () => {
  const script = readScript("check-checkout-demo.mjs");
  const beforeLaunch = script.slice(0, script.indexOf("await startChromium"));
  expect(beforeLaunch).toContain("for (const url of [demo, kasor])");
  expect(beforeLaunch).toContain('["localhost", "127.0.0.1", "beta.kasor.app"].includes(url.hostname)');
  expect(script).toMatch(
    /await press\(tab, "Sell and deposit"\);\s+await press\(tab, "Approve sale"\);[\s\S]*One approval must return to the SOL demo/,
  );
});
