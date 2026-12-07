// BASE_URL=http://localhost:8799 node scripts/measure-home-return.mjs [--wallet]
// Home, a tap on a pack, the pack's back arrow: what the second home asks for and how soon its packs are drawn.
// With --wallet, a throwaway demo wallet is connected and one home load is counted: every chain account it reads, and
// how often. JSON lines; exits 1 when the second home waits for the pack list or an account is read twice.
import assert from "node:assert/strict";
import { openTab, STORIES_SEEN, startChromium } from "./cdp.mjs";

const origin = new URL(process.env.BASE_URL).origin;
const RETURN_BUDGET_MS = 200;
const shown = (selector) =>
  `document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect().height > 0`;

async function phoneTab(browser) {
  const tab = await openTab(browser.cdpUrl, "about:blank");
  await tab.send("Network.enable");
  await tab.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });
  const sent = [];
  tab.on(({ method, params }) => {
    if (method === "Network.requestWillBeSent") sent.push({ at: Date.now(), ...params.request });
  });
  tab.sent = sent;
  return tab;
}

const apiPath = (url) => {
  const u = new URL(url);
  return u.origin === origin && (u.pathname.startsWith("/api/") || u.searchParams.has("_rsc"))
    ? u.pathname + (u.searchParams.has("_rsc") ? " (page data)" : "")
    : undefined;
};

async function homeReturn(browser) {
  const tab = await phoneTab(browser);
  try {
    await tab.send("Page.navigate", { url: `${origin}/?c=pokemon` });
    assert(await tab.waitFor(shown(".pack-title-link"), 30000), "Home drew no pack");
    await tab.js(`document.querySelector(".pack-title-link").click()`);
    assert(await tab.waitFor(`location.pathname.startsWith("/packs/") && ${shown(".pack-page-art")}`, 30000));
    const pack = await tab.js("location.pathname");
    await new Promise((r) => setTimeout(r, 1500));
    const from = Date.now();
    const start = await tab.js(`(() => { document.querySelector("a.back-arrow").click(); return performance.now(); })()`);
    const drawnMs = await tab.js(`new Promise((resolve) => {
      const end = performance.now() + 10000;
      (function frame() {
        if (location.pathname === "/" && ${shown(".pack-info .pack-title")}) resolve(Math.round(performance.now() - ${start}));
        else if (performance.now() > end) resolve(null);
        else requestAnimationFrame(frame);
      })();
    })`);
    await new Promise((r) => setTimeout(r, 2000));
    const landed = await tab.js("location.pathname + location.search");
    const requests = tab.sent.filter((r) => r.at >= from).map((r) => apiPath(r.url)).filter(Boolean);
    const waited = requests.includes("/api/packs") || requests.some((r) => r.startsWith("/ (page data)"));
    const fail = drawnMs === null || drawnMs > RETURN_BUDGET_MS || waited;
    console.log(JSON.stringify({ check: "home after a pack", pack, landed, drawnMs, budget: RETURN_BUDGET_MS, requests, fail }));
    if (fail) process.exitCode = 1;
  } finally {
    await tab.close();
  }
}

async function walletHome(browser) {
  const tab = await phoneTab(browser);
  try {
    await tab.send("Page.navigate", { url: `${origin}/?c=pokemon` });
    const press = async (label) => {
      const control = tab.button(label);
      assert(await tab.waitFor(`Boolean(${control})`, 30000), `Missing ${label}`);
      await tab.js(`(${control}).click()`);
    };
    await press("Connect wallet");
    await press("Try with a demo wallet");
    assert(await tab.waitFor("!!document.querySelector('.account-menu')", 60000), "Demo wallet did not connect");
    await new Promise((r) => setTimeout(r, 4000));
    const from = Date.now();
    await tab.send("Page.reload");
    assert(await tab.waitFor("!!document.querySelector('.account-menu')", 30000), "Wallet not back after reload");
    await new Promise((r) => setTimeout(r, 4000));
    const accounts = new Map();
    for (const r of tab.sent.filter((s) => s.at >= from && new URL(s.url).pathname === "/api/rpc")) {
      for (const call of [JSON.parse(r.postData ?? "null")].flat()) {
        if (!call) continue;
        const key = `${call.method} ${typeof call.params?.[0] === "string" ? call.params[0] : ""}`.trim();
        accounts.set(key, (accounts.get(key) ?? 0) + 1);
      }
    }
    const twice = [...accounts].filter(([, n]) => n > 1).map(([k, n]) => `${k} x${n}`);
    console.log(JSON.stringify({ check: "one home load with a wallet", reads: Object.fromEntries(accounts), twice, fail: twice.length > 0 }));
    if (twice.length > 0) process.exitCode = 1;
  } finally {
    await tab.close();
  }
}

const browser = await startChromium({ name: "measure-home-return" });
try {
  await homeReturn(browser);
  if (process.argv.includes("--wallet")) await walletHome(browser);
} finally {
  browser.stop();
}
