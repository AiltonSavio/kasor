// @ts-check
// BASE_URL=<local devnet server with CHECKOUT_DB_FILE> node scripts/check-token-keep.mjs
// One fresh demo wallet rips on the token page, loses the payment's answer and closes the tab. Continue on Your Cards
// takes it back: to the token page's wait while the Pack opens, then to the Card's screen, where it chooses Keep.

import assert from "node:assert/strict";
import { mintPath } from "../src/lib/routes.ts";
import { fundDemoWallet, phoneTab, requireBaseUrl, sleep, startChromium } from "./cdp.mjs";

const { origin, hostname } = new URL(requireBaseUrl(process.env.BASE_URL));
assert(["localhost", "127.0.0.1"].includes(hostname));
/** @param {string} path */
const get = async (path) => {
  const response = await fetch(origin + path);
  assert(response.ok, `${path}: ${response.status}`);
  return response.json();
};
const mint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const report = await get(`/api/tokens/${mint}/packs`);
assert.equal(report.swapsLive, false);
const pack = report.packs.find(/** @param {{price:number}} p */ (p) => p.price <= 50);
assert(pack, "Need a devnet Pack up to $50 on sale");
const shelf = mintPath(mint, pack.code);
const chrome = await startChromium({ name: "token-keep" });
try {
  /** @param {string} url */
  const visit = async (url) => {
    const tab = await phoneTab(chrome);
    // Keeps a development rebuild from navigating away during wallet approval. With window.loseAnswer set, the payment
    // is submitted and its answer never reaches the page.
    await tab.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `
      window.WebSocket = new Proxy(window.WebSocket, {
        construct(target, args) {
          const ws = Reflect.construct(target, args);
          if (String(args[0]).includes("/_next/hmr")) ws.addEventListener("message", e => {
            if (typeof e.data === "string" && /reloadPage|serverComponentChanges|turbopack-message/.test(e.data)) e.stopImmediatePropagation();
          });
          return ws;
        }
      });
      const request = window.fetch;
      window.fetch = async (...args) => {
        const response = await request(...args);
        if (String(args[0]) === "/api/drip") window.dripped = response.status;
        if (String(args[0]).endsWith("/submitTransaction") && response.ok && window.loseAnswer) {
          window.accepted = true;
          return new Promise(() => {});
        }
        return response;
      };`,
    });
    await tab.send("Page.navigate", { url: origin + url });
    return tab;
  };
  /** @param {string} expr */
  const wait = async (expr, ms = 120000) => {
    if (!(await tab.waitFor(`Boolean(${expr})`, ms)))
      throw new Error(`Waiting for ${expr}: ${(await tab.read()).text.slice(0, 650)}`);
  };
  const rip = 'document.querySelector("main button.rip")';
  const refusal = 'document.querySelector("main .tk-problem[role=alert]")';
  let tab = await visit(shelf);
  await wait(`${rip}?.innerText.includes("Rip · $${pack.price}")`);
  await tab.js(`${rip}.click()`);
  await fundDemoWallet(tab, wait);
  console.log("Devnet", pack.code, "with a fresh demo wallet");
  // The starter funds can land after the drip answers: a refusal for USDC is tried again.
  await tab.js("window.loseAnswer = true");
  for (let n = 0; ; n++) {
    await wait(`${rip} && !${rip}.disabled`);
    await tab.js(`${rip}.click()`);
    await wait(`(window.accepted && location.search.includes("session=")) || ${refusal}`, 180000);
    if (await tab.js("Boolean(window.accepted)")) break;
    const refused = await tab.js(`${refusal}.innerText`);
    assert(refused.includes("enough USDC") && n < 20, refused);
    await sleep(3000);
  }
  const id = await tab.js("new URLSearchParams(location.search).get('session')");
  const read = async () => (await get(`/api/checkout/sessions/${id}`)).session;
  const { wallet } = await read();
  await tab.close();
  console.log("Closed after submission", id);

  tab = await visit("/cards");
  const link = `document.querySelector('a[href*="session=${id}"]')`;
  await wait(link);
  const href = await tab.js(`${link}.getAttribute("href")`);
  const atContinue = await read();
  console.log("Continue", atContinue.state, href);
  if (!atContinue.card)
    assert.equal(
      href,
      mintPath(mint, pack.code, { session: id }),
      "a checkout with no Card yet goes to the token page's wait",
    );
  else assert.equal(href, `/cards/${atContinue.card.address}?session=${id}`);
  await tab.js(`${link}.click()`);
  if (!atContinue.card) {
    await wait(`location.pathname === "${mintPath(mint)}" || location.pathname.startsWith("/cards/")`);
    if (await tab.js(`location.pathname === "${mintPath(mint)}"`)) {
      await wait(
        `document.querySelector(".rip-page[inert]") || location.pathname.startsWith("/cards/")`,
        60000,
      );
      console.log("PASS the token page waits for the paid Pack in place");
    }
  }
  const keep = `[...document.querySelectorAll(".owned-sale .btn")].find((b) => b.innerText.trim() === "Keep" && !b.disabled)`;
  await wait(`location.pathname.startsWith("/cards/")`, 240000);
  await wait(`${tab.button("Skip")} || ${keep}`, 150000);
  await tab.js(`(${tab.button("Skip")})?.click()`);
  await wait(keep);
  const revealed = await read();
  assert.equal(revealed.state, "revealed");
  assert.equal(revealed.pack.code, pack.code);
  assert.equal(revealed.pack.price, String(pack.price * 1_000_000));
  assert.equal(
    await tab.js("location.pathname + location.search"),
    `/cards/${revealed.card.address}?session=${id}`,
  );
  console.log("PASS Continue reached the Card's screen with its choices", revealed.card.address);
  await tab.send("Page.reload", { ignoreCache: true });
  await wait(keep);
  assert.equal((await read()).state, "revealed");
  await tab.js(`(${keep}).click()`);
  await wait(`location.pathname === "/cards"`);
  const kept = await read();
  assert.equal(kept.state, "kept");
  assert.equal(kept.card.address, revealed.card.address);
  assert(!kept.sale && !kept.swap && !kept.salePending);
  assert(
    !(await get(`/api/checkout/sessions?wallet=${wallet}`)).sessions.some(
      /** @param {{id:string}} s */ (s) => s.id === id,
    ),
  );
  await tab.close();

  let paid;
  for (let n = 0; n < 45; n++) {
    paid = (await get(`/api/purchases?network=devnet&wallet=${wallet}`)).purchases.filter(
      /** @param {{payment:string,card?:unknown}} p */ (p) => p.payment === "paid" || p.card,
    );
    if (paid.some(/** @param {{card?:{final:boolean}}} p */ (p) => p.card?.final)) break;
    await sleep(2000);
  }
  assert.equal(paid.length, 1);
  assert(paid[0].card.final);
  assert.equal(paid[0].card.address, kept.card.address);
  assert.equal(paid[0].signature, kept.pack.signature);
  console.log(
    "PASS one payment, one final delivery, no sale or swap",
    kept.pack.signature,
    kept.card.address,
  );
} finally {
  chrome.stop();
}
