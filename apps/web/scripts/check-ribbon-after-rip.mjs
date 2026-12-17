// @ts-check
// BASE_URL=<local devnet server with CHECKOUT_DB_FILE, or https://beta.kasor.app> [MINT=<a token CoinGecko prices>]
//   [VIEWPORT=390x844|1440x900] [SHOT_DIR=<folder>] node scripts/check-ribbon-after-rip.mjs
// One fresh demo wallet rips twice from a token's page: the first rip ends by Skip, the second by a tap on the pouch
// and the full reveal. Each time the Card's screen it lands on must carry the token on its ribbon (ticker, price and
// day's change) within RIBBON_MS, with no reload. Right after a rip the Card's record (`/api/checkout/cards/<card>`)
// can still name no checkout, as it counts a Card only once its delivery is finalized; whether a rip lands before
// that is a matter of timing, so the page is answered `{ origin: null }` for it, as the server answers in that window
// (HOLD_RECORD=0 lets the real answer through). It also prints what the real record said on landing.
// The second rip must also play: the 3D scene through the tear, the burst and the flip, never a hand-over without them.
// It spends two of the cheapest Packs of devnet funds from the starter drip.

import assert from "node:assert/strict";
import { join } from "node:path";
import { mintPath } from "../src/lib/routes.ts";
import { fundDemoWallet, openTab, requireBaseUrl, STORIES_SEEN, sleep, startChromium } from "./cdp.mjs";

const { origin, hostname } = new URL(requireBaseUrl(process.env.BASE_URL));
assert(["localhost", "127.0.0.1", "beta.kasor.app"].includes(hostname), `Not a test server: ${hostname}`);
const mint = process.env.MINT ?? "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const [width, height] = (process.env.VIEWPORT ?? "390x844").split("x").map(Number);
const mobile = width < 700;
const SHOT_DIR = process.env.SHOT_DIR;
const RIBBON_MS = 15_000;
/** @param {string} path */
const get = async (path) => {
  const response = await fetch(origin + path);
  assert(response.ok, `${path}: ${response.status}`);
  return response.json();
};

const ticker = await get(`/api/tokens/${mint}/ticker`);
assert(ticker.priceUsd > 0, `${mint} has no price to print`);
let pack;
for (let n = 0; !pack && n < 60; n++) {
  pack = (await get(`/api/tokens/${mint}/packs`)).packs
    .filter(/** @param {{price:number}} p */ (p) => p.price <= 50)
    .sort(
      /** @param {{price:number}} a
       * @param {{price:number}} b */ (a, b) => a.price - b.price,
    )[0];
  if (!pack) await sleep(5000);
}
assert(pack, "Need a devnet Pack up to $50 on sale");
const shelf = mintPath(mint, pack.code);

const chrome = await startChromium({ name: "ribbon-after-rip" });
let failed = 0;
try {
  const tab = await openTab(chrome.cdpUrl, "about:blank");
  await tab.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
  if (mobile) await tab.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });
  // A tab behind another draws no frames.
  await tab.send("Page.bringToFront");
  await tab.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => {
      const seen = (window.__rip = { phases: [], modes: [] });
      const frame = () => {
        const el = document.querySelector(".rip3d");
        if (el?.dataset.phase && seen.phases.at(-1) !== el.dataset.phase) seen.phases.push(el.dataset.phase);
        if (el && seen.modes.at(-1) !== el.dataset.mode) seen.modes.push(el.dataset.mode);
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    })();`,
  });
  await tab.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `
      const request = window.fetch;
      window.fetch = async (...args) => {
        if (${process.env.HOLD_RECORD !== "0"} && /^\\/api\\/checkout\\/cards\\/[^/?]+$/.test(String(args[0])))
          return Response.json({ origin: null });
        const response = await request(...args);
        if (String(args[0]) === "/api/drip") window.dripped = response.status;
        return response;
      };`,
  });
  /** @param {string} expr */
  const wait = async (expr, ms = 120000) => {
    if (!(await tab.waitFor(`Boolean(${expr})`, ms)))
      throw new Error(`Waiting for ${expr}: ${(await tab.read()).text.slice(0, 650)}`);
  };
  const rip = 'document.querySelector("main button.rip")';
  const ring = 'document.querySelector(".card-page .ring")';

  /** The Pack list is rebuilt now and then; until the Pack is listed it is not offered. */
  const onSale = async () => {
    for (let n = 0; n < 60; n++) {
      const { packs } = await get(`/api/tokens/${mint}/packs`);
      if (packs.some(/** @param {{code:string}} p */ (p) => p.code === pack.code)) return;
      await sleep(5000);
    }
    assert.fail(`${pack.code} is not on sale`);
  };
  /** Rips from the shelf until the scene opens; starter funds still arriving or a stock reread are waited out. */
  const openScene = async () => {
    for (let n = 0; ; n++) {
      await onSale();
      await tab.send("Page.navigate", { url: origin + shelf });
      await wait(`${rip}?.innerText.includes("Rip · $${pack.price}")`);
      await tab.js(`${rip}.click()`);
      const opened = await tab.waitFor(
        `Boolean(document.querySelector(".rip3d") || document.querySelector("main .tk-problem[role=alert]"))`,
        120000,
      );
      const refusal = await tab.js(`document.querySelector("main .tk-problem[role=alert]")?.innerText`);
      if (opened && !refusal) return;
      const seen = await tab.read();
      if (SHOT_DIR) await tab.shot(join(SHOT_DIR, `not-opened-${n}.png`));
      const why = refusal ?? `nothing opened: ${seen.text.slice(0, 300)} | ${seen.buttons.join(", ")}`;
      assert(n < 12, `the rip never opened: ${why}`);
      console.log("Not opened, trying again:", why);
      await sleep(5000);
    }
  };

  /** One rip that ends by `end`, then the Card's screen it lands on. */
  /** @param {string} end */
  const ripThenRibbon = async (end) => {
    const landedBefore = await tab.js(`location.pathname`);
    await openScene();
    await tab.js("window.__rip.phases.length = window.__rip.modes.length = 0");
    if (end === "skip") {
      await wait(tab.button("Skip"), 60000);
      // Skip as soon as the Card is known: the scene hands over straight to the Card's screen.
      await tab.js(`(${tab.button("Skip")}).click()`);
    } else {
      // The tear's prompt shows once the pouch takes a tap.
      await wait(
        `(() => { const h = document.querySelector(".rip3d-hint"); return !!h && getComputedStyle(h).opacity === "1"; })()`,
        60000,
      );
      await sleep(500);
      if (mobile) await tab.tapAt(width / 2, height / 2);
      else {
        for (const type of ["mousePressed", "mouseReleased"])
          await tab.send("Input.dispatchMouseEvent", {
            type,
            x: width / 2,
            y: height / 2,
            button: "left",
            clickCount: 1,
          });
      }
    }
    await wait(
      `location.pathname.startsWith("/cards/") && location.pathname !== ${JSON.stringify(landedBefore)}`,
      180000,
    );
    const landedAt = Date.now();
    if (end === "reveal") {
      await wait(`!document.querySelector(".rip3d")`, 60000);
      const { phases, modes } = await tab.js("window.__rip");
      const played =
        phases.filter(/** @param {string} p */ (p) => p !== "details").join() ===
          "torn,wind,burst,rise,flip,done" && modes.join() === "3d";
      if (!played) failed++;
      console.log(
        `${played ? "PASS" : "FAIL"} reveal at ${width}x${height}: the rip plays the tear, the burst and the flip (${modes.join(" > ")}: ${phases.join(" > ") || "no phase"})`,
      );
    }
    const card = (await tab.js("location.pathname")).split("/")[2];
    const session = new URLSearchParams(await tab.js("location.search")).get("session");
    const record = await get(`/api/checkout/cards/${card}`).then(
      (r) => r.origin,
      (e) => `unread: ${e.message}`,
    );
    const loads = await tab.js(`performance.getEntriesByType("navigation")[0].name`);
    console.log(
      `${end}: landed on ${card} (session ${session}) by ${loads.includes("/cards/") ? "a page load" : "the router"}`,
    );
    console.log(`${end}: the Card's record on landing:`, JSON.stringify(record));
    const shown = await tab.waitFor(`${ring}?.dataset.ribbon === "token"`, RIBBON_MS);
    const data = await tab.js(`({ ...${ring}?.dataset })`);
    if (SHOT_DIR) await tab.shot(join(SHOT_DIR, `ribbon-${end}-${width}.png`));
    const words = `${data.ribbon} "${data.ticker}" ${((Date.now() - landedAt) / 1000).toFixed(1)} s after landing`;
    if (shown && data.ticker?.startsWith(ticker.symbol) && /\$[\d.]+ [+−-]\d/.test(data.ticker)) {
      console.log(`PASS ${end} at ${width}x${height}: the ribbon carries the token: ${words}`);
    } else {
      failed++;
      console.log(`FAIL ${end} at ${width}x${height}: the ribbon reads ${words}`);
    }
    // The checkout waits on a choice before the next rip: keep the Card.
    const keep = `[...document.querySelectorAll(".owned-sale .btn")].find((b) => b.innerText.trim() === "Keep" && !b.disabled)`;
    await wait(keep, 60000);
    await tab.js(`(${keep}).click()`);
    await wait(`location.pathname === "/cards"`);
  };

  await tab.send("Page.navigate", { url: origin + shelf });
  await wait(`${rip}?.innerText.includes("Rip · $${pack.price}")`);
  await tab.js(`${rip}.click()`);
  await fundDemoWallet(tab, wait);
  console.log("Connected a demo wallet; ripping", pack.code, "for", ticker.symbol);

  await ripThenRibbon("skip");
  await ripThenRibbon("reveal");
} finally {
  chrome.stop();
}
process.exit(failed ? 1 : 0);
