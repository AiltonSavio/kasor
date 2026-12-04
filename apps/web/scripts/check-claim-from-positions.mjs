// A winning position claimed from Predictions' Your positions, on devnet, in two steps around the market's result.
//   STEP=bet   MARKET=<open market> SIDE=no DEMO_KEY_FILE=<throwaway devnet keypair with SOL and USDC> BASE_URL=<server> node scripts/check-claim-from-positions.mjs
//   (the market ends, then: pnpm exec tsx scripts/pm-operator.ts devnet resolve <market> --manual no)
//   STEP=claim MARKET=<that market> DEMO_KEY_FILE=<the same key> BASE_URL=<server> node scripts/check-claim-from-positions.mjs
// `bet` bets $5 of the wallet's USDC from the market's bet sheet. `claim` opens Your positions from the Predictions
// screen's button, finds the market under To claim, presses Claim and prints the payout's explorer link. Use a QA market
// (a server with NEXT_PUBLIC_PM_QA_MARKETS=on, `pm-operator.ts devnet create ... --qa-minutes 15`) to do both within
// the hour. [SHOT_DIR=<folder>] saves the screens.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { attachTab, STORIES_SEEN, sleep, startChromium } from "./cdp.mjs";

const origin = new URL(process.env.BASE_URL ?? "http://localhost:3154").origin;
const { STEP: step, MARKET: market, SIDE: side = "no", DEMO_KEY_FILE: keyFile, SHOT_DIR: shots } = process.env;
assert(step === "bet" || step === "claim", "STEP=bet or STEP=claim");
assert(market && keyFile, "MARKET and DEMO_KEY_FILE are needed");
if (shots) mkdirSync(shots, { recursive: true });
const SLOW = 180_000;

const chromium = await startChromium({ name: "claim-from-positions" });
try {
  const tab = await attachTab(chromium.cdpUrl, "about:blank");
  const seed = JSON.parse(readFileSync(keyFile, "utf8")).slice(0, 32);
  await tab.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `${STORIES_SEEN} if (!localStorage.getItem("kasor:demo-wallet")) { localStorage.setItem("kasor:demo-wallet", ${JSON.stringify(JSON.stringify(seed))}); localStorage.setItem("kasor:wallet", "demo"); }`,
  });
  await tab.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await tab.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  const shot = async (name) => shots && (await tab.shot(join(shots, `${step}-${name}.png`)));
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

  if (step === "bet") {
    await tab.send("Page.navigate", { url: new URL(`/predictions/${market}?side=${side}`, origin).href });
    await wait("document.querySelector('dialog[open] .bs-place')", "the bet sheet");
    const wallet = "document.querySelector('dialog[open] .split-pay-wallet')";
    if (await tab.js(`!!${wallet}`)) await tab.js(`${wallet}.click()`);
    await press("Place bet · $5");
    await wait("document.querySelector('.ms-placed a')", "the placed bet");
    await shot("placed");
    console.log(JSON.stringify({ bet: await tab.js("document.querySelector('.ms-placed a').href") }));
  } else {
    await tab.send("Page.navigate", { url: new URL("/predictions", origin).href });
    await press("Your positions");
    await wait("location.pathname === '/predictions/positions'", "Your positions");
    const card = `document.querySelector('#pos-toClaim ~ ul a.mk-open[href="/predictions/${market}"]')?.closest('li')`;
    await wait(card, "the won position under To claim");
    await sleep(1000);
    await shot("to-claim");
    const claim = `${card}.querySelector('.pos-card-claim')`;
    await wait(`${claim} && !${claim}.disabled`, "Claim");
    const words = await tab.js(`${claim}.textContent`);
    await tab.js(`${claim}.click()`);
    const link = `${card}?.querySelector('.pos-card-note a')`;
    await wait(link, "the claim's explorer link");
    await shot("claimed");
    console.log(JSON.stringify({ claimed: words, payout: await tab.js(`${link}.href`) }));
  }
  console.log("PASS");
} finally {
  chromium.stop();
}
