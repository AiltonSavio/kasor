// BASE_URL=http://localhost:8799 node scripts/measure-predictions.mjs
// With a remembered browser wallet that takes 2.8 s to come back (a stand-in that signs nothing), measures:
// - whether the Predictions list is drawn before the wallet is back;
// - one load of an open and of a closed market: how often its history is asked for, and whether the wallet's Cards or
//   Loans are read (program scans of Kasor or Metaplex Core);
// - the list, a market, the market's back arrow: how soon the list is drawn again, and what it asks for.
// JSON lines; exits 1 when one of those fails.
import assert from "node:assert/strict";
import { openTab, STORIES_SEEN, startChromium } from "./cdp.mjs";

const origin = new URL(process.env.BASE_URL).origin;
const RESTORE_MS = 2800;
const RETURN_BUDGET_MS = 200;
const CARD_PROGRAMS = {
  DApmD54mytd2rJ8G3Yj9bBj8fw14Acqp1NMq11BwjfTh: "Kasor (Loans)",
  CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d: "Metaplex Core (Cards)",
};
const shown = (selector) =>
  `[...document.querySelectorAll(${JSON.stringify(selector)})].some((el) => el.getBoundingClientRect().height > 0)`;
const LIST = "a.mk-open, .mk-empty .empty-line";

/** A browser wallet the page remembers, whose silent connect answers after RESTORE_MS. It refuses to sign. */
const SLOW_WALLET = `(() => {
  localStorage.setItem("kasor:wallet", "standard:Slow Wallet");
  const account = { address: "11111111111111111111111111111111", publicKey: new Uint8Array(32),
    chains: ["solana:devnet"], features: ["solana:signTransaction"] };
  const wallet = { version: "1.0.0", name: "Slow Wallet", chains: ["solana:devnet"], accounts: [],
    icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=",
    features: {
      "standard:connect": { version: "1.0.0", connect: () => new Promise((done) => setTimeout(() => {
        window.__walletBackAt = performance.now(); done({ accounts: [account] }); }, ${RESTORE_MS})) },
      "standard:events": { version: "1.0.0", on: () => () => {} },
      "solana:signTransaction": { version: "1.0.0", supportedTransactionVersions: ["legacy", 0],
        signTransaction: async () => { throw new Error("The stand-in wallet signs nothing"); } },
    } };
  const register = (api) => api.register(wallet);
  window.addEventListener("wallet-standard:app-ready", (e) => register(e.detail));
  try { window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: register })); } catch {}
})();`;

async function phoneTab(browser) {
  const tab = await openTab(browser.cdpUrl, "about:blank");
  await tab.send("Network.enable");
  await tab.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN + SLOW_WALLET });
  const sent = [];
  tab.on(({ method, params }) => {
    if (method === "Network.requestWillBeSent") sent.push({ at: Date.now(), ...params.request });
  });
  tab.sent = sent;
  return tab;
}

function summary(requests) {
  const out = { history: 0, market: 0, pageData: 0, pages: [], cardScans: [], rpc: {} };
  for (const r of requests) {
    const u = new URL(r.url);
    if (u.origin !== origin) continue;
    if (u.searchParams.has("_rsc")) {
      out.pageData++;
      out.pages.push(decodeURIComponent(u.pathname) + (u.searchParams.get("side") ? `?side=${u.searchParams.get("side")}` : ""));
    }
    if (u.pathname.endsWith("/history")) out.history++;
    else if (u.pathname.startsWith("/api/pm/markets/")) out.market++;
    if (u.pathname !== "/api/rpc") continue;
    for (const call of [JSON.parse(r.postData ?? "null")].flat()) {
      if (!call) continue;
      out.rpc[call.method] = (out.rpc[call.method] ?? 0) + 1;
      const program = CARD_PROGRAMS[call.params?.[0]];
      if (call.method === "getProgramAccounts" && program) out.cardScans.push(program);
    }
  }
  return out;
}

async function listBeforeWallet(browser) {
  const tab = await phoneTab(browser);
  try {
    await tab.send("Page.navigate", { url: `${origin}/predictions` });
    const listMs = await tab.js(`new Promise((resolve) => {
      const end = performance.now() + 20000;
      (function frame() {
        if (${shown(LIST)}) resolve(Math.round(performance.now()));
        else if (performance.now() > end) resolve(null);
        else requestAnimationFrame(frame);
      })();
    })`);
    assert(await tab.waitFor("window.__walletBackAt !== undefined", 20000), "The stand-in wallet was never asked");
    const walletMs = Math.round(await tab.js("window.__walletBackAt"));
    const fail = listMs === null || listMs >= walletMs;
    console.log(JSON.stringify({ check: "list before the wallet is back", listMs, walletMs, fail }));
    if (fail) process.exitCode = 1;
  } finally {
    await tab.close();
  }
}

async function marketLoad(browser, kind, market) {
  const tab = await phoneTab(browser);
  try {
    await tab.send("Page.navigate", { url: `${origin}/predictions/${encodeURIComponent(market)}` });
    assert(await tab.waitFor(shown(".market-screen:not([aria-busy]) .ms-title"), 30000), "Market never drawn");
    assert(await tab.waitFor("window.__walletBackAt !== undefined", 20000), "The stand-in wallet was never asked");
    await new Promise((r) => setTimeout(r, 6000));
    const log = summary(tab.sent);
    const fail = log.history > 1 || log.cardScans.length > 0;
    console.log(JSON.stringify({ check: `one load of a ${kind} market`, ...log, address: market, fail }));
    if (fail) process.exitCode = 1;
  } finally {
    await tab.close();
  }
}

async function listReturn(browser) {
  const tab = await phoneTab(browser);
  try {
    await tab.send("Page.navigate", { url: `${origin}/predictions` });
    assert(await tab.waitFor(shown("a.mk-open"), 30000), "No open market on the list");
    await tab.js(`document.querySelector("a.mk-open").click()`);
    assert(await tab.waitFor(`location.pathname.startsWith("/predictions/") && ${shown(".ms-title")}`, 30000));
    await new Promise((r) => setTimeout(r, 1500));
    const from = Date.now();
    const start = await tab.js(`(() => { document.querySelector("a.ms-back").click(); return performance.now(); })()`);
    const drawnMs = await tab.js(`new Promise((resolve) => {
      const end = performance.now() + 10000;
      (function frame() {
        if (location.pathname === "/predictions" && ${shown("a.mk-open")}) resolve(Math.round(performance.now() - ${start}));
        else if (performance.now() > end) resolve(null);
        else requestAnimationFrame(frame);
      })();
    })`);
    await new Promise((r) => setTimeout(r, 2000));
    const log = summary(tab.sent.filter((r) => r.at >= from));
    // Page data asked for here is the list's links being fetched ahead, which nothing waits for.
    const fail = drawnMs === null || drawnMs > RETURN_BUDGET_MS;
    console.log(JSON.stringify({ check: "the list after a market", drawnMs, budget: RETURN_BUDGET_MS, ...log, fail }));
    if (fail) process.exitCode = 1;
  } finally {
    await tab.close();
  }
}

const feed = await (await fetch(`${origin}/api/pm/markets`)).json();
const browser = await startChromium({ name: "measure-predictions" });
try {
  await listBeforeWallet(browser);
  if (feed.markets[0]) await marketLoad(browser, "open", feed.markets[0].market);
  if (feed.closed?.[0]) await marketLoad(browser, "closed", feed.closed[0]);
  if (feed.markets[0]) await listReturn(browser);
} finally {
  browser.stop();
}
