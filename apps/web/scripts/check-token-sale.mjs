// @ts-check
// BASE_URL=<local devnet server with CHECKOUT_DB_FILE> node scripts/check-token-sale.mjs
// Uses a fresh demo wallet. Rips one Pack on the token page, sells it from the Card's screen, loses the sale's answer,
// and reloads: the sale is recovered by its signature, and the chain agrees with what the checkout recorded.

import assert from "node:assert/strict";
import { mintPath } from "../src/lib/routes.ts";
import {
  fundDemoWallet,
  phoneTab,
  press,
  requireBaseUrl,
  sleep,
  startChromium,
  TOKEN_SALE,
  USDC_SALE_WORDS,
} from "./cdp.mjs";
import { checkSoldReceipt } from "./check-sold-receipt.mjs";

const origin = new URL(requireBaseUrl(process.env.BASE_URL)).origin;
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const mint = process.env.MINT ?? USDC;
const report = await (await fetch(`${origin}/api/tokens/${mint}/packs`)).json();
assert.equal(report.swapsLive, false);
const pack = report.packs
  .filter(/** @param {{price:number}} p */ (p) => p.price <= 50)
  .sort(
    /** @param {{price:number}} a
     * @param {{price:number}} b */ (a, b) => a.price - b.price,
  )[0];
assert(pack, "No devnet Pack up to $50 on sale");
const chromium = await startChromium({ name: "token-sale" });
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
  // The sale is sent and its answer never reaches the page.
  await tab.js(`{
    const request = window.fetch;
    window.fetch = async (...args) => {
      const response = await request(...args);
      if (String(args[0]).endsWith("/submitTransaction")) {
        window.saleSent = response.ok;
        return new Promise(() => {});
      }
      return response;
    };
  }`);
  if (mint === USDC) await press(tab, USDC_SALE_WORDS, { wait });
  else {
    await wait(TOKEN_SALE);
    await tab.js(`(${TOKEN_SALE}).click()`);
  }
  await wait("window.saleSent");
  console.log("Sale sent, its answer lost; reloading");
  await tab.send("Page.reload", { ignoreCache: true });
  let sold;
  for (let n = 0; n < 60; n++) {
    sold = await read();
    if (sold.state === "sold") break;
    await sleep(3000);
  }
  assert.equal(sold.state, "sold", JSON.stringify(sold));
  await wait(`document.querySelector("main.sold-page .sold-sale")`, 120000);
  assert.equal(await tab.js("location.pathname"), `/cards/${revealed.card.address}`);
  await checkSoldReceipt(tab, sold, report.token.symbol);
  console.log("PASS the reloaded Card's screen shows the Card sold", sold.sale.signature);
  await verifySale(sold.pack.signature, sold.sale.signature, pack.price, BigInt(sold.sale.amount));
} finally {
  chromium.stop();
}

// Compares the finalized transaction balances with the checkout's record, independently of the checkout server.
/**
 * @param {string} payment
 * @param {string} sale
 * @param {number} price
 * @param {bigint} recorded
 */
async function verifySale(payment, sale, price, recorded) {
  /** @param {string} signature */
  async function deltas(signature) {
    const response = await fetch("https://api.devnet.solana.com", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getTransaction",
        params: [signature, { commitment: "finalized", maxSupportedTransactionVersion: 1 }],
      }),
    });
    const { result } = await response.json();
    assert(result, `No finalized transaction for ${signature}`);
    assert.equal(result.meta.err, null);
    const changes = new Map();
    for (const [balances, sign] of [
      [result.meta.preTokenBalances, -1n],
      [result.meta.postTokenBalances, 1n],
    ]) {
      for (const b of balances) {
        if (b.mint === "Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr") {
          changes.set(b.owner, (changes.get(b.owner) ?? 0n) + sign * BigInt(b.uiTokenAmount.amount));
        }
      }
    }
    return changes;
  }
  let paid;
  for (let n = 0; n < 30 && !paid; n++) paid = await deltas(payment).catch(() => sleep(2000));
  assert(paid, "Payment transaction unavailable");
  const buyers = [...paid.keys()].filter((owner) => paid.get(owner) === -BigInt(Math.round(price * 1e6)));
  assert.equal(buyers.length, 1);
  let sold;
  for (let n = 0; n < 30 && !sold; n++) sold = await deltas(sale).catch(() => sleep(2000));
  assert(sold, "Sale transaction unavailable");
  const received = sold.get(buyers[0]);
  assert.equal(received, recorded);
  console.log("PASS payment and sale for the same wallet:", received, "USDC base units, as recorded");
}
