// @ts-check
// Rip again with a Card, on devnet at phone size: from the reveal of one pack to the second Card and back to the first.
//   BASE_URL=<a devnet server with the drip and packs> [MINT=<token, USDC by default>] [SHOT_DIR=<folder>] \
//     node scripts/check-rip-again.mjs
// A fresh demo wallet takes one starter drip and rips one $25 One Piece pack on a token's page. On the revealed Card it presses Borrow,
// picks Rip again, and rips the pack the sheet offers first. The run must land on the second Card, which carries no
// Loan (Borrow and Sell, no Repay); Your Cards must show the two as one run; then the first Card's Repay must return it
// while the second stays held. It prints the purchase, Borrow, second purchase and repayment explorer links. Spends
// devnet USDC only. When the drip refuses (a few starter wallets an hour from one address), DEMO_KEY_FILE=<a throwaway
// devnet keypair file holding SOL and devnet USDC> opens that key as the browser's demo wallet instead.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  attachTab,
  BORROW_BUTTON,
  press,
  requireBaseUrl,
  STORIES_SEEN,
  setPhoneMetrics,
  sleep,
  startChromium,
} from "./cdp.mjs";
import { readPackTargets } from "./token-pack-targets.mjs";

const origin = new URL(requireBaseUrl(process.env.BASE_URL)).origin;
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const SLOW = 180_000;
const { purchase: onePiece } = await readPackTargets(origin);
assert(onePiece, "Need a $25 Pack on sale for the token");

const chromium = await startChromium({ name: "rip-again" });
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
  await setPhoneMetrics(tab);
  await tab.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  /** @param {string} name */
  const shot = async (name) => shots && (await tab.shot(join(shots, `${name}.png`)));
  /**
   * @param {string} expression
   * @param {string} label
   */
  const wait = async (expression, label, ms = SLOW) => {
    if (await tab.waitFor(`Boolean(${expression})`, ms)) return;
    await shot("timeout");
    const { url, text } = await tab.read();
    throw new Error(`Waiting for ${label} at ${url}: ${text.slice(0, 1500)}`);
  };
  /**
   * @param {string} control
   * @param {string} label
   */
  const click = async (control, label) => {
    await wait(control, label);
    assert(
      await tab.js(`(() => { const b = ${control}; if (!b) return false; b.click(); return true; })()`),
      label,
    );
  };
  /** @param {string} label */
  const pressButton = (label) => press(tab, label, { wait: (expression) => wait(expression, label) });
  /** @param {string} what */
  const explorer = async (what) => {
    const link = `document.querySelector('a[title="View the ${what} on the explorer"]')`;
    await wait(link, `the ${what}'s explorer link`);
    return tab.js(`${link}.href`);
  };
  const text = () => tab.js("document.querySelector('main')?.innerText ?? document.body.innerText");

  await tab.send("Page.navigate", { url: origin + onePiece });
  await wait("document.readyState === 'complete' && location.pathname === '/'", "the pack screen");
  if (!keyFile) {
    await pressButton("Connect wallet");
    await pressButton("Try with a demo wallet");
  }
  await wait("document.querySelector('.account-menu')", "the connected wallet");
  await pressButton("Rip · $25");
  await pressButton("Skip");
  await wait("/^\\/cards\\/[^/]+$/.test(location.pathname)", "the first Card");
  if (await tab.js("!!document.querySelector('.rip3d')")) await pressButton("Skip");
  await wait("!document.querySelector('.rip3d')", "the revealed first Card");
  const first = await tab.js("location.pathname.split('/')[2]");
  const purchase = await explorer("purchase");
  console.log(JSON.stringify({ first, purchase }));
  await shot("1-reveal");

  await pressButton(BORROW_BUTTON);
  await wait(`location.pathname === '/cards/${first}/trade'`, "the Borrow sheet");
  await click(
    `[...document.querySelectorAll('[aria-label="What to borrow for"] button')].find((b) => b.textContent.trim() === "Rip again")`,
    "the Rip again tab",
  );
  await wait("document.querySelector('.rip-packs, .rip-none')", "the packs Rip again offers");
  if (await tab.js("!!document.querySelector('.rip-none')")) {
    await shot("2-no-offer");
    throw new Error(
      `This Card has no Rip again offer: ${await tab.js("document.querySelector('.rip-none').innerText")}`,
    );
  }
  const ripButton = "document.querySelector('.ticket-bar button:not(:disabled)')";
  await wait(`document.querySelector('.rip-pack.on') && ${ripButton}`, "a picked pack and Rip again");
  const sheet = await tab.js(
    `({ pack: document.querySelector('.rip-pack.on .rip-pack-name').innerText, line: document.querySelector('.rip-pack.on .rip-pack-line').innerText, figures: document.querySelector('.rip-figures').innerText, button: ${ripButton}.innerText })`,
  );
  console.log(JSON.stringify({ sheet }));
  await shot("2-sheet");

  await click(ripButton, "Rip again");
  await wait("document.querySelector('.card-wait')", "the Borrow's wait");
  await shot("3-wait");
  await wait(
    `/^\\/cards\\/[^/]+$/.test(location.pathname) && !location.pathname.includes('${first}')`,
    "the second Card",
    300_000,
  );
  const second = await tab.js("location.pathname.split('/')[2]");
  await wait(
    `!document.querySelector('.card-wait') && ${tab.button(BORROW_BUTTON)}`,
    "the second Card's screen",
  );
  await sleep(1500);
  const secondText = await text();
  assert.match(secondText, /Sell for \$/, "the second Card can be sold");
  assert.doesNotMatch(secondText, /Repay/, "the second Card carries no Loan");
  const secondPurchase = await explorer("purchase");
  console.log(JSON.stringify({ second, secondPurchase }));
  await shot("4-second-card");

  await tab.send("Page.navigate", { url: new URL("/cards", origin).href });
  const run = "document.querySelector('.yours-run')";
  await wait(run, "the run on Your Cards");
  await sleep(1500);
  const runText = await tab.js(`${run}.innerText`);
  assert.match(runText, /Run · 2 packs/, "the run's heading");
  for (const card of [first, second])
    assert(
      await tab.js(`!!${run}.querySelector('a.yours-row[href="/cards/${card}"]')`),
      `${card} in the run`,
    );
  assert.match(runText, /Repay \$[\d.,]+ by/, "the first Card's debt in the run");
  assert.match(runText, /Yours, no Loan/, "the second Card in the run");
  console.log(JSON.stringify({ run: runText }));
  await shot("5-your-cards");

  await tab.send("Page.navigate", { url: new URL(`/cards/${first}`, origin).href });
  await wait(tab.button("Repay ("), "the first Card's Repay");
  const borrow = await explorer("borrow");
  await shot("6-loan");
  await pressButton("Repay (");
  await wait(
    "[...document.querySelectorAll('h1,h2')].some((el) => el.innerText === 'Card returned')",
    "the repaid first Card",
    120_000,
  );
  const repayment = await explorer("repayment");
  await shot("7-returned");
  console.log(JSON.stringify({ borrow, repayment }));

  await tab.send("Page.navigate", { url: new URL(`/cards/${second}`, origin).href });
  await wait(tab.button(BORROW_BUTTON), "the second Card, still held");
  assert.doesNotMatch(await text(), /Repay/, "the second Card still carries no Loan");
  await shot("8-second-still-held");
  console.log("PASS");
} finally {
  chromium.stop();
}
