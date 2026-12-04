// A bet placed from a market's screen with a Loan against one of the Player's Cards, on devnet.
//   BASE_URL=<a devnet server with the drip, packs and prediction markets> [SHOT_DIR=<folder>] node scripts/check-bet-with-loan.mjs
// A fresh demo wallet takes one starter drip and rips one $25 One Piece pack. Then, on the phone, it opens the first
// open market, presses Yes, picks the new Card in the bet sheet and presses Borrow & bet. The Card's ticket must place
// the bet on arrival through the Card's own Borrow (its wait screen), the Loan must show on Your Cards and the bet on
// Predictions' Your positions as From a Loan. It prints the purchase and the Borrow's explorer links. Spends devnet
// USDC only; the Loan is left open (the Settle Bot or a Repay closes it). When the drip refuses (it allows a few starter
// wallets an hour from one address), DEMO_KEY_FILE=<a throwaway devnet keypair file holding SOL and devnet USDC> opens
// that key as the browser's demo wallet instead.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { attachTab, STORIES_SEEN, sleep, startChromium } from "./cdp.mjs";

const origin = new URL(process.env.BASE_URL ?? "http://localhost:3154").origin;
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const SLOW = 180_000;

const now = Date.now() / 1000;
const { markets } = await (await fetch(new URL("/api/pm/markets", origin), { cache: "no-store" })).json();
const market = markets.find((m) => m.end > now + 3600 && !m.winner);
assert(market, "No open devnet market to bet on");

const chromium = await startChromium({ name: "bet-with-loan" });
try {
  const tab = await attachTab(chromium.cdpUrl, "about:blank");
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });
  const keyFile = process.env.DEMO_KEY_FILE;
  if (keyFile) {
    const seed = JSON.parse(readFileSync(keyFile, "utf8")).slice(0, 32);
    await tab.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `if (!localStorage.getItem("kasor:demo-wallet")) { localStorage.setItem("kasor:demo-wallet", ${JSON.stringify(JSON.stringify(seed))}); localStorage.setItem("kasor:wallet", "demo"); }`,
    });
  }
  await tab.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await tab.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  const shot = async (name) => shots && (await tab.shot(join(shots, `${name}.png`)));
  const wait = async (expression, label, ms = SLOW) => {
    if (await tab.waitFor(`Boolean(${expression})`, ms)) return;
    await shot("timeout");
    const { url, text } = await tab.read();
    throw new Error(`Waiting for ${label} at ${url}: ${text.slice(0, 1500)}`);
  };
  const press = async (label) => {
    const control = tab.button(label);
    await wait(control, label);
    assert(await tab.js(`(() => { const b = ${control}; if (!b) return false; b.click(); return true; })()`));
  };
  const explorer = async (what) => {
    const link = `document.querySelector('a[title="View the ${what} on the explorer"]')`;
    await wait(link, what);
    return tab.js(`${link}.href`);
  };

  // LOAN_CARD=<Card> checks a Loan an earlier run left, without buying a pack or betting again.
  let card = process.env.LOAN_CARD;
  if (!card) {
    await tab.send("Page.navigate", { url: new URL("/?c=onepiece", origin).href });
    await wait("document.readyState === 'complete' && location.pathname === '/'", "the pack screen");
    if (!keyFile) {
      await press("Connect wallet");
      await press("Try with a demo wallet");
    }
    await wait("document.querySelector('.account-menu')", "the connected wallet");
    await press("Rip · $25");
    await press("Skip");
    await wait("location.pathname.startsWith('/cards/')", "the purchased Card");
    if (await tab.js("!!document.querySelector('.rip3d')")) await press("Skip");
    await wait("!document.querySelector('.rip3d')", "the revealed Card");
    card = await tab.js("location.pathname.split('/')[2]");
    const purchase = await explorer("purchase");
    console.log(JSON.stringify({ card, purchase, market: market.market, title: market.title }));

    await tab.send("Page.navigate", { url: new URL(`/predictions/${market.market}?side=yes`, origin).href });
    const tile = `[...document.querySelectorAll('dialog[open] .split-pay-card:not(.split-pay-sk)')][0]`;
    await wait(tile, "the Card in the bet sheet");
    await shot("sheet-wallet");
    await tab.js(`${tile}.click()`);
    await wait(tab.button("Borrow & bet"), "Borrow & bet");
    await shot("sheet-card");
    await press("Borrow & bet");
    await wait(`location.pathname === '/cards/${card}/trade' && location.search.includes('${market.market}')`, "the Card's ticket");
    console.log("arrived at the Card's Predictions tab with the market and side");
    await wait("document.querySelector('.card-wait')", "the Borrow's wait screen");
    await shot("wait");
    await wait(tab.button("See your Card"), "the placed bet", 240_000);
    await shot("placed");
    await press("See your Card");
  }
  await tab.send("Page.navigate", { url: new URL(`/cards/${card}`, origin).href });
  await wait("!document.querySelector('.card-wait')", "the Card's screen");
  // A rerun's fresh browser keeps no receipt of the Loan an earlier run opened: read its signature from the explorer then.
  const borrow = process.env.LOAN_CARD ? undefined : await explorer("borrow");
  await shot("loan");
  console.log(JSON.stringify({ card, borrow }));

  await tab.send("Page.navigate", { url: new URL("/cards", origin).href });
  const row = `document.querySelector('a.yours-row[href="/cards/${card}"]')`;
  await wait(row, "the Card's Loan on Your Cards");
  await sleep(1500);
  await shot("your-cards");
  // In the browser that placed it the row is "On a prediction market"; a rerun's fresh browser knows only "On loan".
  const section = await tab.js(`${row}.closest('.yours-section').querySelector('.yours-heading').textContent`);
  const owed = await tab.js(`${row}.textContent`);
  assert.match(`${section} ${owed}`, process.env.LOAN_CARD ? /On loan|prediction/ : /On a prediction market/);
  console.log(JSON.stringify({ yourCards: `${section}: ${owed}` }));

  await tab.send("Page.navigate", { url: new URL("/predictions/positions", origin).href });
  await wait(
    process.env.LOAN_CARD ? "document.querySelector('.pos-card')" : "document.querySelector('.pos-card-loan')",
    "the position From a Loan on Your positions",
  );
  await sleep(1500);
  await shot("positions");
  console.log(JSON.stringify({ positions: await tab.js("document.querySelector('main').innerText") }));
  console.log("PASS");
} finally {
  chromium.stop();
}
