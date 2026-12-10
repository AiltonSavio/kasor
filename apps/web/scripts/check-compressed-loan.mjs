// DEMO_KEY_FILE=<throwaway devnet key holding the Card, SOL and USDC> CARD=<its compressed Card> BASE_URL=<devnet server> \
//   [SHOT_DIR=<folder>] node scripts/check-compressed-loan.mjs repay|leave
// A compressed Card through the app: its screen offers to borrow, the Borrow opens a long with it, and then either
// repay (the Card returns to the wallet, a live leaf the wallet owns) or leave (the Loan stays open for the Settle Bot).
// The server needs COMPRESSED_CARDS_ENABLED=on and COMPRESSED_LOOKUP_TABLE. JSON lines; exit 1 on any failure.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BORROW_BUTTON, openTab, STORIES_SEEN, startChromium } from "./cdp.mjs";

const mode = process.argv[2];
assert(mode === "repay" || mode === "leave", "usage: check-compressed-loan.mjs repay|leave");
const origin = new URL(process.env.BASE_URL ?? "http://localhost:3111").origin;
const card = process.env.CARD;
const keyFile = process.env.DEMO_KEY_FILE;
assert(card && keyFile, "CARD and DEMO_KEY_FILE are required");
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });

async function asset() {
  const answer = await fetch(`${origin}/api/rpc`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAsset", params: { id: card } }),
  });
  const { result } = await answer.json();
  return result;
}

const browser = await startChromium({ name: "check-compressed-loan" });
const tab = await openTab(browser.cdpUrl, "about:blank");
const shot = async (name) => shots && (await tab.shot(join(shots, `${mode}-${name}.png`)));
const press = async (label, ms = 60_000) => {
  const control = tab.button(label);
  if (!(await tab.waitFor(`Boolean(${control})`, ms))) {
    await shot("missing");
    const { url, text } = await tab.read();
    throw new Error(`Missing ${label} at ${url}: ${text.slice(0, 1200)}`);
  }
  await tab.js(`(${control}).click()`);
};
const receipt = async (what) => {
  const link = `document.querySelector('a[title="View the ${what} on the explorer"]')`;
  return (await tab.waitFor(`Boolean(${link})`, 30_000)) ? tab.js(`${link}.href`) : undefined;
};

let failed = false;
try {
  const before = await asset();
  const player = before.ownership.owner;
  assert.equal(before.compression.compressed, true, "the Card is not compressed");
  console.log(JSON.stringify({ card, player, name: before.content.metadata.name }));

  const seed = JSON.parse(readFileSync(keyFile, "utf8")).slice(0, 32);
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });
  await tab.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `if (!localStorage.getItem("kasor:demo-wallet")) { localStorage.setItem("kasor:demo-wallet", ${JSON.stringify(JSON.stringify(seed))}); localStorage.setItem("kasor:wallet", "demo"); }`,
  });
  await tab.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await tab.send("Page.navigate", { url: `${origin}/cards/${card}` });
  await press(BORROW_BUTTON, 120_000);
  await shot("card");
  await press("Open long");
  await shot("terms");
  await press("See your Card", 180_000);
  const borrow = await receipt("borrow");
  await shot("borrowed");
  const custody = (await asset()).ownership.owner;
  assert.notEqual(custody, player, "the Card did not leave the wallet");
  console.log(JSON.stringify({ step: "borrow", borrow, custody }));

  if (mode === "repay") {
    await tab.send("Page.navigate", { url: `${origin}/cards/${card}` });
    await press("Repay (", 120_000);
    assert(
      await tab.waitFor("[...document.querySelectorAll('h1,h2')].some(el => el.innerText === 'Card returned')", 120_000),
      "Repayment did not finish",
    );
    const repayment = await receipt("repayment");
    await shot("returned");
    const after = await asset();
    assert.equal(after.ownership.owner, player, "the Card is not back in the wallet");
    assert.equal(after.burnt, false);
    assert.equal(after.ownership.delegated, false, "the Card came back with a delegate");
    console.log(JSON.stringify({ step: "repay", repayment, owner: after.ownership.owner }));
  }
} catch (error) {
  console.log(JSON.stringify({ ok: false, error: String(error) }));
  failed = true;
} finally {
  browser.stop();
}
console.log(JSON.stringify({ mode, failed }));
if (failed) process.exitCode = 1;
