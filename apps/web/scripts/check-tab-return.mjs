// @ts-check
// BASE_URL=<local devnet server with the token checkout on> [STATE=<file>] [SHOT_DIR=<folder>] [ONLY=<screen name>] \
//   [MINT=<token the checkout pays out in, USDC by default>] node scripts/check-tab-return.mjs
//
// Ana leaves the tab and comes back: whatever was drawn stays drawn while the app asks again. For every screen in
// `tab-return-screens.mjs` the check draws the screen, makes every read slow (3 s), and comes back to the tab three
// times, eleven minutes later each time by the page's clock, so every held answer is out of date. It fails when a skeleton
// shows, or when a heading, button or picture that was drawn leaves the page (a figure inside it may change).
//
// It needs one demo wallet that holds a Card and the token checkout that ripped it. The first run makes them (one starter
// drip and the cheapest Pack, about $25 of devnet USDC) and, with STATE, keeps the wallet and the checkout's
// secret in that file (a throwaway devnet key: keep it out of the repository), so a later run comes back to the same ones.

import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mintPath } from "../src/lib/routes.ts";
import { phoneTab, press, requireBaseUrl, STORIES_SEEN, sleep, startChromium } from "./cdp.mjs";
import { TAB_RETURN_SCREENS, unlisted } from "./tab-return-screens.mjs";

const { missing, gone } = unlisted(join(import.meta.dirname, "../src/app"));
if (missing.length || gone.length) {
  console.error("FAIL the screen list in scripts/tab-return-screens.mjs is out of date:", { missing, gone });
  process.exit(1);
}

const origin = new URL(requireBaseUrl(process.env.BASE_URL)).origin;
const STATE = process.env.STATE;
const SHOT_DIR = process.env.SHOT_DIR;
const SLOW_MS = 3000;
const AWAY_MS = 11 * 60_000;
const mint = process.env.MINT ?? "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

// Runs before every document: the page's clock can be moved on, the tab can be hidden, and a development rebuild never
// reloads the page under the check.
const BEFORE_PAGE = `
  ${STORIES_SEEN}
  {
    const now = Date.now.bind(Date);
    window.__away = 0;
    Date.now = () => now() + window.__away;
    window.__hidden = false;
    Object.defineProperty(Document.prototype, "visibilityState", { configurable: true, get: () => (window.__hidden ? "hidden" : "visible") });
    Object.defineProperty(Document.prototype, "hidden", { configurable: true, get: () => window.__hidden });
    window.WebSocket = new Proxy(window.WebSocket, {
      construct(target, args) {
        const ws = Reflect.construct(target, args);
        if (String(args[0]).includes("/_next/")) ws.addEventListener("message", (e) => {
          if (typeof e.data === "string" && /reloadPage|serverComponentChanges|turbopack-message/.test(e.data)) e.stopImmediatePropagation();
        });
        return ws;
      },
    });
  }`;

// What the screen shows, as the check compares it: skeletons on screen, and the headings, buttons and pictures drawn,
// with their figures masked so a price that moves is not a change.
const WATCH = `(() => {
  const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  const skeletal = (el) =>
    [...el.classList].some((c) => c === "sk" || c.startsWith("sk-") || /-sk(-|$)/.test(c) || c.includes("skeleton")) ||
    (el.getAttribute("aria-busy") === "true" && el.tagName !== "BUTTON");
  const words = (el) => el.textContent.replace(/[\\d$.,%:+\\-−·…]+/g, "#").replace(/\\s+/g, " ").trim();
  window.__drawn = () =>
    [...new Set([...document.querySelectorAll("h1, h2, h3, button, a.btn, img[alt]")].filter(shown)
      .map((el) => el.tagName === "IMG" ? "picture " + el.alt : el.tagName.toLowerCase() + " " + words(el))
      .filter((label) => label.replace(/[#\\s]/g, "").length > 2))].sort();
  window.__skeletons = () =>
    [...document.querySelectorAll("[class], [aria-busy]")].filter((el) => skeletal(el) && shown(el))
      .map((el) => el.tagName.toLowerCase() + "." + [...el.classList].join("."));
  window.__watch = (drawn) => {
    window.__faults = [];
    const look = () => {
      const now = new Set(window.__drawn());
      for (const s of window.__skeletons()) window.__faults.push({ at: window.__round, skeleton: s });
      const instead = [...now].filter((label) => !drawn.includes(label)).slice(0, 4);
      for (const label of drawn) if (!now.has(label)) window.__faults.push({ at: window.__round, gone: label, instead });
    };
    window.__observer?.disconnect();
    window.__observer = new MutationObserver(look);
    window.__observer.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
  };
})()`;

const chromium = await startChromium({ name: "tab-return" });
const results = [];
try {
  const tab = await phoneTab(chromium, { attach: true, source: BEFORE_PAGE });
  /** @param {string} expr */
  const wait = async (expr, ms = 60_000) => {
    if (!(await tab.waitFor(`Boolean(${expr})`, ms)))
      throw new Error(`Waiting for ${expr}: ${(await tab.read()).text.slice(0, 600)}`);
  };
  /** @param {string} path */
  const go = async (path) => {
    await tab.send("Page.navigate", { url: origin + path });
    await wait("document.readyState === 'complete'");
  };

  const world = await setUp();
  console.log("Wallet", world.wallet, "Card", world.card, "checkout", world.checkout);

  // Slow reads: every fetch the page makes waits SLOW_MS while `slow` is on.
  let slow = false;
  const held = new Set();
  tab.on(({ method, params }) => {
    if (method !== "Fetch.requestPaused") return;
    const release = () => tab.send("Fetch.continueRequest", { requestId: params.requestId }).catch(() => {});
    if (!slow) return void release();
    const done = sleep(SLOW_MS).then(release);
    held.add(done);
    void done.finally(() => held.delete(done));
  });
  const patterns = [{ resourceType: "Fetch" }, { resourceType: "XHR" }].map((p) => ({
    ...p,
    urlPattern: "*",
  }));

  for (const screen of TAB_RETURN_SCREENS) {
    if (process.env.ONLY && screen.name !== process.env.ONLY) continue;
    const path = screen.path(world);
    await go(path);
    await tab.js(WATCH);
    /** @type {string[]} */
    const drawn = await settled();
    await tab.send("Fetch.enable", { patterns });
    slow = true;
    await tab.js(`window.__round = 0; window.__watch(${JSON.stringify(drawn)})`);
    for (let round = 1; round <= 3; round += 1) {
      await tab.js(
        `window.__round = ${round}; window.__hidden = true; document.dispatchEvent(new Event("visibilitychange", { bubbles: true })); window.dispatchEvent(new Event("blur"))`,
      );
      await sleep(300);
      await tab.js(`window.__away += ${AWAY_MS}; window.__hidden = false;
        document.dispatchEvent(new Event("visibilitychange", { bubbles: true })); window.dispatchEvent(new Event("focus"))`);
      await sleep(SLOW_MS + 2000);
    }
    slow = false;
    await Promise.all([...held]);
    await tab.send("Fetch.disable");
    await sleep(1500);
    /** @type {{at:number,skeleton?:string,gone?:string,instead?:string[]}[]} */
    const faults = await tab.js("window.__faults");
    const after = await tab.js("window.__drawn()");
    const kept = drawn.filter((label) => !after.includes(label));
    const unique = [
      ...new Map(
        faults.map((f) => [JSON.stringify({ ...f, at: undefined, instead: undefined }), f]),
      ).values(),
    ];
    if (SHOT_DIR) await tab.shot(join(SHOT_DIR, `${screen.name.replace(/\W+/g, "-")}.png`));
    const pass = unique.length === 0;
    results.push({ screen: screen.name, pass });
    console.log(`${pass ? "PASS" : "FAIL"} ${screen.name} (${path}): ${drawn.length} drawn`);
    for (const f of unique.slice(0, 12))
      console.log(
        `  return ${f.at}: ${f.skeleton ? `skeleton ${f.skeleton}` : `gone: ${f.gone}`}`,
        f.instead?.length ? `(drawn instead: ${f.instead.join(" | ")})` : "",
      );
    if (kept.length) console.log("  still gone after the returns:", kept);
  }

  /** Waits until the screen stops changing: no skeleton, and the same things drawn for two seconds. */
  async function settled() {
    const end = Date.now() + 90_000;
    let last = "";
    let since = Date.now();
    while (Date.now() < end) {
      const [skeletons, drawn] = await tab.js("[window.__skeletons(), window.__drawn()]");
      const now = JSON.stringify(drawn);
      if (skeletons.length || now !== last) {
        last = now;
        since = Date.now();
      } else if (Date.now() - since >= 2000) return drawn;
      await sleep(250);
    }
    throw new Error(`the screen never settled: ${(await tab.read()).text.slice(0, 400)}`);
  }

  /** The wallet, its Card and the checkout that ripped it: kept in STATE, or made now. */
  async function setUp() {
    if (STATE && existsSync(STATE)) {
      const saved = JSON.parse(readFileSync(STATE, "utf8"));
      await go("/terms");
      await tab.js(
        `(() => { for (const [k, v] of Object.entries(${JSON.stringify(saved.storage)})) localStorage.setItem(k, v); })()`,
      );
      // A state saved before the old checkout page went names it: the checkout now rides on the Card's screen.
      const id = new URL(origin + saved.world.checkout).searchParams.get("session");
      return { ...saved.world, checkout: `/cards/${saved.world.card}?session=${id}` };
    }
    // Rips on the token page, as a Player does. Devnet Packs change as they are ripped, and one is refused (before any
    // payment) until the server reads it again: each try takes the next Pack the server offers.
    const rip = 'document.querySelector("main button.rip")';
    const refusal = 'document.querySelector("main .tk-problem[role=alert]")';
    let connected = false;
    for (let tries = 0; ; tries++) {
      assert(tries < 12, "No devnet Pack up to $50 could be ripped in 12 tries");
      if (tries > 0) await sleep(20_000);
      const report = await (await fetch(`${origin}/api/tokens/${mint}/packs`)).json();
      const offered = report.packs
        .filter(/** @param {{price:number}} p */ (p) => p.price <= 50)
        .sort(
          /** @param {{price:number}} a
           * @param {{price:number}} b */ (a, b) => a.price - b.price,
        );
      const pack = offered[tries % Math.max(offered.length, 1)];
      if (!pack) continue;
      await go(mintPath(mint, pack.code));
      await wait(`${rip}?.innerText.includes("Rip · $${pack.price}")`);
      if (!connected) {
        await tab.js(`${rip}.click()`);
        await press(tab, "Try with a demo wallet", { wait });
        connected = true;
      }
      // Rip stays the connect button until the chosen wallet is in and its chooser has closed; then it is off while
      // the starter funds arrive, and says what she is short of.
      await wait(
        `document.querySelector(".account-menu") && !document.querySelector("dialog[open]") && ${rip} && !${rip}.disabled && !document.querySelector("main .tk-note")`,
        120_000,
      );
      console.log("Ripping", pack.code, "with a devnet demo wallet");
      await tab.js(`${rip}.click()`);
      await wait(`location.pathname.startsWith("/cards/") || ${refusal}`, 180_000);
      if (await tab.js(`location.pathname.startsWith("/cards/")`)) break;
      console.log(pack.code, "refused before payment; trying again:", await tab.js(`${refusal}.innerText`));
    }
    const keep = `[...document.querySelectorAll(".owned-sale .btn")].find((b) => b.innerText.trim() === "Keep" && !b.disabled)`;
    await wait(`${tab.button("Skip")} || ${keep}`, 150_000);
    await tab.js(`(${tab.button("Skip")})?.click()`);
    await wait(keep, 120_000);
    const checkout = await tab.js("location.pathname + location.search");
    const id = new URL(origin + checkout).searchParams.get("session");
    const { session } = await (await fetch(`${origin}/api/checkout/sessions/${id}`)).json();
    const world = {
      mint,
      code: session.pack.code,
      card: session.card.address,
      checkout,
      wallet: session.wallet,
    };
    const storage = await tab.js(
      "Object.fromEntries(Object.keys(localStorage).filter((k) => k.startsWith('kasor:')).map((k) => [k, localStorage.getItem(k)]))",
    );
    if (STATE) writeFileSync(STATE, JSON.stringify({ world, storage }), { mode: 0o600 });
    return world;
  }
} finally {
  chromium.stop();
}

const failed = results.filter((r) => !r.pass);
console.log(
  `${results.length - failed.length} of ${results.length} screens kept what they drew on a tab return`,
);
process.exit(failed.length || results.length === 0 ? 1 : 0);
