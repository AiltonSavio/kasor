// BASE_URL=http://localhost:3111 [SHOT_DIR=<folder>] node scripts/check-hover.mjs
// With a mouse over them, the Pack Split card, a market card and a row of Your Cards each change, and change back.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { openTab, sleep, startChromium, WITH_MOUSE } from "./cdp.mjs";

const base = process.env.BASE_URL ?? "http://localhost:3111";
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });

const SPLIT = `(() => { const c = document.querySelector(".split-card");
  return { border: getComputedStyle(c).borderColor, light: getComputedStyle(c.querySelector(".split-card-light")).filter,
    slabs: [...c.querySelectorAll(".split-card-slab")].map(s => getComputedStyle(s).translate + " " + getComputedStyle(s).rotate) }; })()`;
const market = (card) => `(() => { const c = document.querySelector(${JSON.stringify(card)}), p = c.querySelector(".mk-pic > *");
  return { border: getComputedStyle(c).borderColor, fill: getComputedStyle(c).backgroundColor,
    title: getComputedStyle(c.querySelector(".mk-title")).color, lift: getComputedStyle(p).translate, scale: getComputedStyle(p).scale }; })()`;
const ROW = `(() => { const r = document.querySelector("a.yours-row");
  return { wash: getComputedStyle(r, "::before").opacity, card: getComputedStyle(r.querySelector(".yours-thumb")).transform,
    name: getComputedStyle(r.querySelector(".yours-name")).color }; })()`;

const CASES = [
  { name: "split", screen: "home", target: ".split-card", read: SPLIT, changes: ["border", "light", "slabs"] },
  { name: "market-lead", screen: "direct-bets", target: ".mk.lead .mk-open", read: market(".mk.lead"), changes: ["border", "fill", "title", "lift", "scale"] },
  { name: "market", screen: "direct-bets", target: ".mk:not(.lead) .mk-open", read: market(".mk:not(.lead)"), changes: ["border", "fill", "title", "lift", "scale"] },
  { name: "yours-row", screen: "yours", target: "a.yours-row", read: ROW, changes: ["wash", "card", "name"] },
];

const browser = await startChromium({ name: "hover", args: [WITH_MOUSE] });
try {
  const tab = await openTab(browser.cdpUrl, "about:blank");
  await tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  const mouse = (x, y) => tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  const shot = async (file) => {
    if (!shots) return;
    const { data } = await tab.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(`${shots}/${file}.png`, Buffer.from(data, "base64"));
  };
  for (const c of CASES) {
    const target = JSON.stringify(c.target);
    await mouse(1, 1);
    await tab.send("Page.navigate", { url: `${base}/dev/screens/${c.screen}` });
    assert(await tab.waitFor(`!!document.querySelector(${target})`), `${c.screen} shows ${c.target}`);
    await tab.js(`document.fonts.ready.then(() => document.querySelector(${target}).scrollIntoView({ block: "center" }))`);
    await sleep(1200);
    const rest = await tab.js(c.read);
    await shot(`${c.name}-rest`);
    const box = await tab.js(`(() => { const b = document.querySelector(${target}).getBoundingClientRect();
      return { x: b.left + Math.min(b.width / 2, 60), y: b.top + b.height / 2 }; })()`);
    await mouse(box.x, box.y);
    await sleep(600);
    const over = await tab.js(c.read);
    await shot(`${c.name}-hover`);
    await mouse(1, 1);
    await sleep(600);
    const after = await tab.js(c.read);
    console.log(c.name, { rest, over });
    for (const key of c.changes)
      assert.notDeepEqual(over[key], rest[key], `${c.name}: ${key} changes under the pointer`);
    assert.deepEqual(after, rest, `${c.name}: back to rest when the pointer leaves`);
  }
  console.log("PASS: hover");
} finally {
  browser.stop();
}
