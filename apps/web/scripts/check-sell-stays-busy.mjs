// BASE_URL=<local devnet server with CHECKOUT_DB_FILE> [MINT=<token>] node scripts/check-sell-stays-busy.mjs
// Uses a fresh demo wallet and spends one devnet Pack. Rips on the token page, taps the gold Sell on the Card's screen
// and looks at every frame until the sold screen is drawn: each must show the busy Sell button ("Selling your Card"),
// a full-screen wait or the sold screen. A frame with none of them is the fault of ticket 255 (the button gone for a
// second before the sold screen), and fails the check.
import assert from "node:assert/strict";
import { attachTab, STORIES_SEEN, sleep, startChromium } from "./cdp.mjs";

const origin = new URL(process.env.BASE_URL).origin;
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const mint = process.env.MINT ?? USDC;
// A Pack's swap sizes are quoted in the background: none may be eligible for a few minutes after a deploy.
let report;
let pack;
for (let n = 0; n < 30 && !pack; n++) {
  if (n > 0) await sleep(10000);
  report = await (await fetch(`${origin}/api/tokens/${mint}/packs`)).json();
  assert.equal(report.swapsLive, false);
  pack = report.packs
    .filter((p) => p.eligibility.state === "available" && p.price <= 50)
    .sort((a, b) => a.price - b.price)[0];
}
assert(pack, "No eligible devnet Pack up to $50 within five minutes");
const chromium = await startChromium({ name: "sell-stays-busy" });
try {
  const tab = await attachTab(chromium.cdpUrl, "about:blank");
  await tab.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });
  await tab.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `
      const request = window.fetch;
      window.fetch = async (...args) => {
        const response = await request(...args);
        if (String(args[0]) === "/api/drip") window.dripped = response.status;
        return response;
      };`,
  });
  await tab.send("Page.navigate", { url: `${origin}/?token=${mint}&pack=${pack.code}` });
  const wait = async (expr, ms = 60000) => {
    if (!(await tab.waitFor(`Boolean(${expr})`, ms)))
      throw new Error(`Waiting for ${expr}: ${(await tab.read()).text.slice(0, 600)}`);
  };
  const press = async (text) => {
    await wait(tab.button(text));
    await tab.js(`(${tab.button(text)}).click()`);
  };
  const rip = 'document.querySelector("main button.rip")';
  const refusal = 'document.querySelector("main .tk-problem[role=alert]")';
  await wait(`${rip}?.innerText.includes("Rip · $${pack.price}")`);
  await tab.js(`${rip}.click()`);
  await press("Try with a demo wallet");
  await wait("window.dripped === 200", 120000);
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
  await wait(`${tab.button("Skip")} || ${tab.button("Sell for $")}`, 150000);
  await tab.js(`(${tab.button("Skip")})?.click()`);
  await wait(tab.button("Sell for $"), 90000);
  const revealed = await read();
  assert.equal(revealed.state, "revealed");
  console.log("Revealed", revealed.card.address, "payment", revealed.pack.signature);
  const label = mint === USDC ? "Sell for $" : `Sell for ${report.token.symbol}`;
  await wait(`(${tab.button(label)}) && !(${tab.button(label)}).disabled`, 90000);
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
    (${tab.button(label)}).click();
    requestAnimationFrame(look);
  }`);
  await wait(`window.sellFrames.at(-1)?.shows === "sold"`, 180000);
  const frames = await tab.js("window.sellFrames");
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
  assert(busy.every((f) => f.words === "Selling your Card"), `Busy words: ${[...new Set(busy.map((f) => f.words))]}`);
  assert(busy.every((f) => f.gold), "The busy button is not the gold one she tapped");
  assert(busy.every((f) => f.others === 0), "An action beside the busy Sell could still be pressed");
  console.log("PASS every frame from the tap to the sold screen shows the busy Sell, with nothing else pressable");
} finally {
  chromium.stop();
}
