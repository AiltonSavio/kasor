//   BASE_URL=http://localhost:3112 [SHOT_DIR=<folder>] node scripts/check-wallet-reload.mjs
// A browser wallet connected before a reload is connected after it, with no click and no prompt, and the header never
// reads Connect wallet in between. The wallet is a wallet-standard fixture injected before the page's scripts: it answers
// a silent connect only while it trusts the site, as a real wallet does.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { attachTab, STORIES_SEEN, sleep, startChromium } from "./cdp.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:3112";
const SHOTS = process.env.SHOT_DIR;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const chromium = await startChromium({ name: "wallet-reload" });

let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};

const FIXTURE = `(() => {
  const TRUST = "fixture-wallet:trusted";
  const account = { address: "11111111111111111111111111111111", publicKey: new Uint8Array(32), chains: ["solana:devnet", "solana:mainnet"], features: ["solana:signTransaction"] };
  const seen = (window.__walletReload = { calls: [], connectFrames: 0, firstHint: undefined, frames: 0 });
  const wallet = {
    version: "1.0.0",
    name: "Reload wallet",
    icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=",
    chains: account.chains,
    accounts: [],
    features: {
      "standard:connect": { version: "1.0.0", connect: async (input) => {
        seen.calls.push(input && input.silent ? "silent" : "prompt");
        if (input && input.silent && !localStorage.getItem(TRUST)) return { accounts: [] };
        localStorage.setItem(TRUST, "1");
        return { accounts: [account] };
      } },
      "standard:disconnect": { version: "1.0.0", disconnect: async () => localStorage.removeItem(TRUST) },
      "solana:signTransaction": { version: "1.0.0", supportedTransactionVersions: [0], signTransaction: async () => { throw new Error("The fixture wallet signs nothing."); } },
    },
  };
  const register = () => {
    const hand = (api) => api.register(wallet);
    window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: hand }));
    window.addEventListener("wallet-standard:app-ready", (e) => hand(e.detail));
  };
  const late = Number(localStorage.getItem("fixture-wallet:late-ms") || 0);
  if (late) setTimeout(register, late); else register();
  const frame = () => {
    const root = document.documentElement;
    const header = document.querySelector(".site-header");
    if (header) {
      seen.frames++;
      if (seen.firstHint === undefined) seen.firstHint = root.dataset.wallet ?? "unset";
      const words = [...header.querySelectorAll("button")].some((b) => b.textContent.includes("Connect wallet"));
      if (words || root.dataset.wallet === "none") seen.connectFrames++;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
})()`;

const tab = await attachTab(chromium.cdpUrl, "about:blank");
await tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await tab.send("Page.enable");
await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: FIXTURE });
const shot = (name) => (SHOTS ? tab.shot(join(SHOTS, name)) : undefined);
const HEADER_READY = `document.readyState === "complete" && !!document.querySelector(".site-header") && !document.querySelector(".site-header .header-hold")`;
const load = async () => {
  await tab.send("Page.navigate", { url: `${BASE}/` });
  const ok = await tab.waitFor(HEADER_READY, 90_000);
  await sleep(400);
  return ok;
};
const pill = () =>
  tab.js(`document.querySelector(".site-header .account-menu button")?.textContent.trim() ?? document.querySelector(".site-header button.btn.chip")?.textContent.trim() ?? ""`);
const seen = () => tab.js(`JSON.stringify(window.__walletReload)`).then(JSON.parse);
const stored = () =>
  tab.js(`JSON.stringify([localStorage.getItem("kasor:wallet"), localStorage.getItem("kasor:wallet-address")])`);
const connect = async () => {
  await tab.js(`document.querySelector(".site-header button.btn.chip").click(); 1`);
  await tab.waitFor(`[...document.querySelectorAll("dialog[open] button")].some((b) => b.textContent.includes("Reload wallet"))`, 20_000);
  await tab.js(`[...document.querySelectorAll("dialog[open] button")].find((b) => b.textContent.includes("Reload wallet")).click(); 1`);
  return tab.waitFor(`!!document.querySelector(".site-header .account-menu")`, 20_000);
};

await load();
await tab.js(`${STORIES_SEEN} localStorage.removeItem("kasor:wallet"); localStorage.removeItem("kasor:wallet-address"); localStorage.removeItem("fixture-wallet:trusted"); localStorage.removeItem("fixture-wallet:late-ms"); 1`);
check("no wallet: the header reads Connect wallet", (await load()) && (await pill()) === "Connect wallet", await pill());
check("the fixture wallet connects from the dialog", await connect(), await pill());
check("the wallet's name and address are remembered", (await stored()) === `["standard:Reload wallet","11111111111111111111111111111111"]`, await stored());
await shot("1-connected.png");

await load();
let s = await seen();
check("reload: the wallet is connected with no click", (await pill()) === "1111…1111", await pill());
check("reload: the wallet was asked once, silently, and never prompted", s.calls.join() === "silent", s.calls.join() || "not asked");
check("reload: the first paint already holds the wallet's address", s.firstHint === "back", s.firstHint);
check("reload: the header never read Connect wallet", s.connectFrames === 0 && s.frames > 5, `${s.connectFrames} of ${s.frames} frames`);
await shot("2-after-reload.png");

await tab.js(`localStorage.setItem("fixture-wallet:late-ms", "700"); 1`);
await load();
s = await seen();
check("a wallet that registers 0.7 s after the page still comes back", (await pill()) === "1111…1111" && s.calls.join() === "silent", `${await pill()}, ${s.calls.join()}`);
check("and the header never read Connect wallet while it waited", s.connectFrames === 0, `${s.connectFrames} of ${s.frames} frames`);
await tab.js(`localStorage.removeItem("fixture-wallet:late-ms"); 1`);

await load();
await tab.js(`document.querySelector(".site-header .account-menu button").click(); 1`);
await tab.waitFor(`[...document.querySelectorAll(".site-header [role=menuitem]")].some((b) => b.textContent.trim() === "Disconnect")`, 10_000);
await tab.js(`[...document.querySelectorAll(".site-header [role=menuitem]")].find((b) => b.textContent.trim() === "Disconnect").click(); 1`);
await tab.waitFor(`document.querySelector(".site-header button.btn.chip")?.textContent.trim() === "Connect wallet"`, 10_000);
check("Disconnect forgets the wallet", (await stored()) === "[null,null]", await stored());
await load();
s = await seen();
check("reload after Disconnect: Connect wallet, and the wallet is not asked", (await pill()) === "Connect wallet" && s.calls.length === 0, `${await pill()}, ${s.calls.join() || "not asked"}`);
check("reload after Disconnect: Connect wallet from the first paint", s.firstHint === "none", s.firstHint);
await shot("3-after-disconnect-reload.png");

await connect();
await tab.js(`localStorage.removeItem("fixture-wallet:trusted"); 1`);
await load();
s = await seen();
check("a wallet that no longer trusts the site: Connect wallet, asked silently only", (await pill()) === "Connect wallet" && s.calls.join() === "silent", `${await pill()}, ${s.calls.join()}`);
check("and it is forgotten, so the next load does not ask again", (await stored()) === "[null,null]", await stored());

console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
