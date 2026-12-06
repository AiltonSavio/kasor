// The pack page's skeleton against the pack it stands for, at 390x844 (ticket 155). With the dev server up:
//   BASE_URL=http://localhost:3112 [PAGE=/packs/pokemon_25] [SHOT_DIR=<folder>] node scripts/check-pack-skeleton.mjs
// The pack list is held back until the skeleton is measured, then let through. Each part (title, the two lines, the stage
// and its art, the tabs, the Rip button and its bar) must keep its place and size when the pack arrives; a text line keeps its
// top and height, its width being the name's. The browser's own layout-shift entries after the pack arrives must sum to 0.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openTab, STORIES_SEEN, sleep, startChromium } from "./cdp.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:3112";
const PAGE = process.env.PAGE ?? "/packs/pokemon_25";
const SHOTS = process.env.SHOT_DIR;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};

const PARTS = {
  title: ".pack-page-main .pack-title",
  facts: ".pack-page-main .pack-facts",
  borrow: ".pack-page-main .pack-borrow",
  stage: ".pack-page-main .pack-stage",
  art: ".pack-page-main .pack-page-art",
  tabs: ".pack-page-main .pack-tabs",
  rip: ".pack-page-main .rip-bar .rip",
  bar: ".pack-page-main .rip-bar",
};
const TEXT_LINES = new Set(["title", "facts", "borrow"]);
const READ = `(() => {
  const out = {};
  for (const [k, sel] of Object.entries(${JSON.stringify(PARTS)})) {
    const el = document.querySelector(sel);
    const r = el?.getBoundingClientRect();
    out[k] = r ? [r.left, r.top + scrollY, r.width, r.height].map((n) => Math.round(n * 10) / 10) : null;
  }
  return out;
})()`;

const chromium = await startChromium({ name: "pack-skeleton" });
const tab = await openTab(chromium.cdpUrl, "about:blank");
await tab.send("Emulation.setDeviceMetricsOverride", {
  width: 390,
  height: 844,
  deviceScaleFactor: 2,
  mobile: true,
});
await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });
await tab.send("Page.addScriptToEvaluateOnNewDocument", {
  source: `window.__shifts = []; new PerformanceObserver((list) => { for (const e of list.getEntries()) window.__shifts.push({ value: e.value, nodes: e.sources.map((s) => s.node?.className ?? s.node?.nodeName) }); }).observe({ type: "layout-shift", buffered: true });`,
});
const serverHtml = await (await fetch(BASE + PAGE)).text();
const serverDrewPack =
  serverHtml.includes('class="pack-page-art"') && !serverHtml.includes('class="sk-pack-page"');
await tab.send("Page.addScriptToEvaluateOnNewDocument", {
  source: `
  function firstPackFrame() {
    const boxes = ${READ};
    window.__firstPackFrame ??= {};
    for (const [key,box] of Object.entries(boxes)) if(box && !window.__firstPackFrame[key]) window.__firstPackFrame[key]=box;
    if (!Object.values(boxes).every(Boolean)) requestAnimationFrame(firstPackFrame);
  }
  requestAnimationFrame(firstPackFrame);
`,
});
let askedList = false;
let release;
const held = new Promise((resolve) => {
  release = resolve;
});
await tab.send("Fetch.enable", { patterns: [{ urlPattern: "*/api/packs*", requestStage: "Request" }] });
tab.on(async (m) => {
  if (m.method !== "Fetch.requestPaused") return;
  if (new URL(m.params.request.url).pathname === "/api/packs") askedList = true;
  await held;
  void tab.send("Fetch.continueRequest", { requestId: m.params.requestId });
});

await tab.send("Page.navigate", { url: BASE + PAGE });
if (serverDrewPack) {
  check(
    "the first HTML contains pack art and the first frame draws it",
    await tab.waitFor("!!window.__firstPackFrame?.bar"),
  );
} else {
  check("the skeleton shows", await tab.waitFor(`!!document.querySelector(".sk-pack-page")`, 90_000, 50));
}
// the page measures its stage once it has hydrated: give a dev server time to get there
await tab.waitFor(`!!document.querySelector(".pack-page")?.style.getPropertyValue("--stage-top")`, 15_000);
await sleep(500);
const skeleton = await tab.js(serverDrewPack ? "window.__firstPackFrame" : READ);
const shiftsBefore = serverDrewPack ? 0 : await tab.js("window.__shifts.length");
if (SHOTS) await tab.shot(join(SHOTS, "pack-skeleton.png"));
release();
check(
  "the pack arrives",
  await tab.waitFor(
    `!document.querySelector(".sk-pack-page") && !!document.querySelector(".pack-page-main .pack-title")`,
    60_000,
    30,
  ),
);
await sleep(3000);
const arrived = await tab.js(READ);
if (serverDrewPack) check("the pack opens without requesting the catalogue", !askedList);
if (SHOTS) await tab.shot(join(SHOTS, "pack-loaded.png"));

for (const part of Object.keys(PARTS)) {
  const a = skeleton[part];
  const b = arrived[part];
  const kept = (i) =>
    (serverDrewPack && part === "tabs" && i === 3) ||
    (TEXT_LINES.has(part) && (i === 0 || i === 2)) ||
    Math.abs(a[i] - b[i]) < 0.6;
  const same = !!a && !!b && a.every((_, i) => kept(i));
  check(`${part} keeps its place and size`, same, `skeleton ${JSON.stringify(a)}, pack ${JSON.stringify(b)}`);
}
const shifts = (await tab.js("window.__shifts")).slice(shiftsBefore);
const total = shifts.reduce((sum, s) => sum + s.value, 0);
check("no layout shift once the pack arrives", total === 0, JSON.stringify(shifts));

console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
await chromium.stop();
process.exit(failed ? 1 : 0);
