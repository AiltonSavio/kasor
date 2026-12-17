// @ts-check
// BASE_URL=<local devnet server with CHECKOUT_DB_FILE> [MINT=<token>] node scripts/check-sell-stays-busy.mjs
// Uses a fresh demo wallet and spends one devnet Pack. Rips on the token page, taps the gold Sell on the Card's screen
// and looks at every frame until the sold screen is drawn: each must show the busy Sell button ("Selling your Card"),
// a full-screen wait or the sold screen. A frame with none of them fails the check.

import assert from "node:assert/strict";
import { mintPath } from "../src/lib/routes.ts";
import {
  fundDemoWallet,
  phoneTab,
  requireBaseUrl,
  sleep,
  startChromium,
  TOKEN_SALE,
  USDC_SALE_WORDS,
} from "./cdp.mjs";

const origin = new URL(requireBaseUrl(process.env.BASE_URL)).origin;
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const mint = process.env.MINT ?? USDC;
// The Pack list is built after a deploy's first read: none may be listed for a few minutes.
let report;
let pack;
for (let n = 0; n < 30 && !pack; n++) {
  if (n > 0) await sleep(10000);
  report = await (await fetch(`${origin}/api/tokens/${mint}/packs`)).json();
  assert.equal(report.swapsLive, false);
  pack = report.packs
    .filter(/** @param {{price:number}} p */ (p) => p.price <= 50)
    .sort(
      /** @param {{price:number}} a
       * @param {{price:number}} b */ (a, b) => a.price - b.price,
    )[0];
}
assert(pack, "No devnet Pack up to $50 on sale within five minutes");
const chromium = await startChromium({ name: "sell-stays-busy" });
try {
  const tab = await phoneTab(chromium, { attach: true });
  await tab.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `
      const request = window.fetch;
      window.fetch = async (...args) => {
        const response = await request(...args);
        if (String(args[0]) === "/api/drip") window.dripped = response.status;
        return response;
      };`,
  });
  await tab.send("Page.navigate", { url: origin + mintPath(mint, pack.code) });
  /** @param {string} expr */
  const wait = async (expr, ms = 60000) => {
    if (!(await tab.waitFor(`Boolean(${expr})`, ms)))
      throw new Error(`Waiting for ${expr}: ${(await tab.read()).text.slice(0, 600)}`);
  };
  const rip = 'document.querySelector("main button.rip")';
  const refusal = 'document.querySelector("main .tk-problem[role=alert]")';
  await wait(`${rip}?.innerText.includes("Rip · $${pack.price}")`);
  await tab.js(`${rip}.click()`);
  await fundDemoWallet(tab, wait);
  console.log("Funded devnet demo wallet, buying", pack.code);
  // The starter funds can land after the drip answers: a refusal for USDC is tried again.
  for (let n = 0; ; n++) {
    await wait(`${rip} && !${rip}.disabled`, 120000);
    await tab.js(`${rip}.click()`);
    await wait(`location.pathname.startsWith("/cards/") || ${refusal}`, 180000);
    if (await tab.js(`location.pathname.startsWith("/cards/")`)) break;
    const refused = await tab.js(`${refusal}.innerText`);
    assert(refused.includes("enough USDC") && n < 20, refused);
    await sleep(3000);
  }
  const id = await tab.js("new URLSearchParams(location.search).get('session')");
  const read = async () => (await (await fetch(`${origin}/api/checkout/sessions/${id}`)).json()).session;
  await wait(`${tab.button("Skip")} || ${tab.button(USDC_SALE_WORDS)}`, 150000);
  await tab.js(`(${tab.button("Skip")})?.click()`);
  await wait(tab.button(USDC_SALE_WORDS), 90000);
  const revealed = await read();
  assert.equal(revealed.state, "revealed");
  console.log("Revealed", revealed.card.address, "payment", revealed.pack.signature);
  const sell = mint === USDC ? tab.button(USDC_SALE_WORDS) : TOKEN_SALE;
  await wait(`(${sell}) && !(${sell}).disabled`, 90000);
  // The tap and the first look run in one task, so no frame between them is missed.
  await tab.js(`{
    window.sellFrames = [];
    const look = () => {
      const busy = document.querySelector('.owned-sale .btn[aria-busy="true"]');
      const sold = document.querySelector("main.sold-page .sold-sale");
      const wait = document.querySelector(".card-wait");
      window.sellFrames.push({
        at: Math.round(performance.now()),
        shows: sold ? "sold" : busy ? "busy" : wait ? "wait" : "gap",
        words: busy?.textContent ?? "",
        gold: busy?.classList.contains("primary") ?? false,
        others: [...document.querySelectorAll(".owned-sale .btn")].filter((b) => b !== busy && !b.disabled).length,
      });
      if (!sold) requestAnimationFrame(look);
    };
    (${sell}).click();
    requestAnimationFrame(look);
  }`);
  await wait(`window.sellFrames.at(-1)?.shows === "sold"`, 180000);
  /** @type {{shows:string,at:number,words:string,gold:boolean,others:number}[]} */
  const frames = await tab.js("window.sellFrames");
  /** @type {{shows:string,from:number,to:number}[]} */
  const runs = [];
  for (const f of frames) {
    const last = runs.at(-1);
    if (last?.shows === f.shows) last.to = f.at;
    else runs.push({ shows: f.shows, from: f.at, to: f.at });
  }
  console.log(`${frames.length} frames:`, runs.map((r) => `${r.shows} ${r.to - r.from} ms`).join(", "));
  const gaps = runs.filter((r) => r.shows === "gap");
  assert.equal(gaps.length, 0, `Frames with no busy Sell button and no sold screen: ${JSON.stringify(gaps)}`);
  const busy = frames.filter((f) => f.shows === "busy");
  assert(busy.length > 0, "The Sell button was never busy");
  assert(
    busy.every((f) => f.words === "Selling your Card"),
    `Busy words: ${[...new Set(busy.map((f) => f.words))]}`,
  );
  assert(
    busy.every((f) => f.gold),
    "The busy button is not the gold one she tapped",
  );
  assert(
    busy.every((f) => f.others === 0),
    "An action beside the busy Sell could still be pressed",
  );
  console.log(
    "PASS every frame from the tap to the sold screen shows the busy Sell, with nothing else pressable",
  );
} finally {
  chromium.stop();
}
