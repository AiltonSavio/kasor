//   BASE_URL=http://localhost:3112 [SHOT_DIR=<folder>] node scripts/check-first-paint.mjs
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { attachTab, sleep, startChromium } from "./cdp.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:3112";
const SHOTS = process.env.SHOT_DIR;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const SETTLE_MS = Number(process.env.SETTLE_MS ?? 5000);
const LAST_PACK_COOKIE = "kasor-pack";

let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};

const listed = await fetch(`${BASE}/api/packs`).then((r) => r.json());
const packs = listed.packs ?? [];
if (packs.length < 2) {
  console.log(`FAIL  the server lists ${packs.length} packs; the check needs two or more`);
  process.exit(1);
}

let warm = false;
for (const end = Date.now() + 120_000; !warm && Date.now() < end; ) {
  warm = (await fetch(`${BASE}/`).then((r) => r.text())).includes('class="pack-title">' + packs[0].name.replace(/&/g, "&amp;"));
  if (!warm) await sleep(1000);
}
check("the server draws the first pack once its cache is warm", warm);

const chromium = await startChromium({ name: "first-paint" });
const tab = await attachTab(chromium.cdpUrl, "about:blank");
await tab.send("Network.enable");

const WATCH = `(() => {
  if (window.__paint) return;
  const p = (window.__paint = { frames: [], shifts: [] });
  new PerformanceObserver(list => {
    for(const e of list.getEntries()) if (!e.hadRecentInput) p.shifts.push({value:e.value, nodes:e.sources.map(s=>s.node?.className)});
  }).observe({type:"layout-shift",buffered:true});
  const box = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return [r.left, r.top, r.width, r.height].map((n) => Math.round(n * 100) / 100);
  };
  let last = "";
  const frame = () => {
    const title = document.querySelector(".pack-info .pack-title");
    if (title) {
      const lift = document.querySelector(".carousel-item .pack-lift.selected");
      const item = lift?.closest(".carousel-item");
      const view = item?.closest(".carousel-viewport");
      const f = {
        skeleton: !!document.querySelector(".sk-packs"),
        title: box(title),
        titleText: title.textContent.trim(),
        rip: box(document.querySelector(".pack-info .rip")),
        // the chosen pack's centre against the carousel's centre, and how many packs stand on top of each other at one spot
        packOffset: item && view ? Math.round((box(item)[0] + box(item)[2] / 2 - (box(view)[0] + box(view)[2] / 2)) * 100) / 100 : null,
        stacked: [...document.querySelectorAll(".carousel-item")].filter((el) => getComputedStyle(el).visibility !== "hidden").map((el) => Math.round(el.getBoundingClientRect().left)).filter((x, i, all) => all.indexOf(x) !== i).length,
      };
      const key = JSON.stringify(f);
      if (key !== last) {
        last = key;
        p.frames.push({ t: Math.round(performance.now()), ...f });
      }
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
})()`;
await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: WATCH });

const sameBox = (a, b) => !!a && !!b && a.every((n, i) => Math.abs(n - b[i]) <= 0.5);

let documents = 0;
tab.on((m) => {
  if (m.method === "Page.frameNavigated" && !m.params.frame.parentId) documents++;
});

async function load(path) {
  const loaded = new Promise((resolve) => tab.on((m) => m.method === "Page.loadEventFired" && resolve()));
  const before = documents;
  await tab.send("Page.navigate", { url: `${BASE}${path}` });
  await loaded;
  await sleep(SETTLE_MS);
  const frames = await tab.js("window.__paint.frames");
  frames.documents = documents - before;
  frames.shifts = await tab.js("window.__paint.shifts");
  return frames;
}

function checkRun(label, frames, expect = {}) {
  check(`${label}: zero layout shift`, frames.shifts.length === 0, JSON.stringify(frames.shifts));
  const first = frames[0];
  const settled = frames.at(-1);
  check(`${label}: the page loads once and stays`, frames.documents === 1, `${frames.documents} documents`);
  if (!first) return check(`${label}: a title is drawn`, false, "no frame had a title");
  check(`${label}: the first frame with a title is the real pack, not the skeleton`, !first.skeleton);
  check(
    `${label}: the title keeps its box and its words from first paint to settled`,
    sameBox(first.title, settled.title) && first.titleText === settled.titleText,
    `first ${JSON.stringify(first.title)} "${first.titleText}", settled ${JSON.stringify(settled.title)} "${settled.titleText}"`,
  );
  // a frame can be painted while the HTML still streams in, with the title parsed and the button not yet: the button's first box
  // is the first frame that draws it
  const firstRip = frames.find((f) => f.rip)?.rip ?? null;
  check(
    `${label}: the Rip button keeps its box from the first frame that draws it`,
    sameBox(firstRip, settled.rip),
    `first ${JSON.stringify(firstRip)}, settled ${JSON.stringify(settled.rip)}`,
  );
  check(
    `${label}: the chosen pack stands in the middle from the first frame, none stacked`,
    first.packOffset !== null && Math.abs(first.packOffset) <= 0.5 && first.stacked === 0,
    `offset ${first.packOffset}, stacked ${first.stacked}`,
  );
  if (expect.title) check(`${label}: the pack is ${expect.title}`, first.titleText === expect.title, first.titleText);
  if (frames.length > 1)
    console.log(`      ${frames.length} distinct frames: ${frames.map((f) => `${f.t}ms ${f.skeleton ? "skeleton" : f.titleText}`).join(" → ")}`);
}

const sizes = [
  { name: "phone", width: 400, height: 700, deviceScaleFactor: 3, mobile: true },
  { name: "desktop", width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
];

for (const size of sizes) {
  await tab.send("Emulation.setDeviceMetricsOverride", size);
  await tab.send("Network.clearBrowserCache");
  await tab.send("Network.clearBrowserCookies");
  checkRun(`${size.name}, cold cache`, await load("/"));
  if (SHOTS) await tab.shot(join(SHOTS, `home-${size.name}.png`));
  checkRun(`${size.name}, warm cache`, await load("/"));
}

await tab.send("Emulation.setDeviceMetricsOverride", sizes[0]);
const other = packs[1];
await tab.send("Network.setCookie", { name: LAST_PACK_COOKIE, value: other.code, url: BASE, path: "/" });
checkRun(`last pack ${other.code} in the cookie`, await load("/"), { title: other.name });
if (SHOTS) await tab.shot(join(SHOTS, "home-last-pack.png"));

const chip = other.category.chip;
const inChip = packs.filter((p) => p.category.chip === chip);
const second = inChip[1] ?? inChip[0];
await tab.send("Network.setCookie", { name: LAST_PACK_COOKIE, value: second.code, url: BASE, path: "/" });
checkRun(`?c=${chip} with ${second.code} in the cookie`, await load(`/?c=${chip}`), { title: second.name });
const away = packs.find((p) => p.category.chip !== chip);
if (away) {
  await tab.send("Network.setCookie", { name: LAST_PACK_COOKIE, value: away.code, url: BASE, path: "/" });
  checkRun(`?c=${chip} with ${away.code} (another chip) in the cookie`, await load(`/?c=${chip}`), { title: inChip[0].name });
}

const LAYOUT = `JSON.stringify({
  title: document.querySelector(".pack-info .pack-title")?.textContent.trim(),
  boxes: [...document.querySelectorAll(".carousel-item, .pack-info .pack-title, .pack-info .rip")]
    .filter((el) => getComputedStyle(el).visibility !== "hidden")
    .map((el) => { const r = el.getBoundingClientRect(); return [el.className, ...[r.left, r.top, r.width, r.height].map((n) => Math.round(n * 10) / 10)].join(" "); }),
})`;
await tab.send("Network.deleteCookies", { name: LAST_PACK_COOKIE, url: BASE });
for (const size of sizes) {
  await tab.send("Emulation.setDeviceMetricsOverride", size);
  await tab.send("Emulation.setScriptExecutionDisabled", { value: true });
  await load("/");
  const html = JSON.parse(await tab.js(LAYOUT));
  await tab.send("Emulation.setScriptExecutionDisabled", { value: false });
  await load("/");
  const settled = JSON.parse(await tab.js(LAYOUT));
  check(
    `${size.name}: the server's HTML, with no script run, stands as the settled page`,
    html.title === settled.title && JSON.stringify(html.boxes) === JSON.stringify(settled.boxes),
    `${html.boxes.length} boxes${JSON.stringify(html.boxes) === JSON.stringify(settled.boxes) ? "" : `; html ${JSON.stringify(html.boxes)} settled ${JSON.stringify(settled.boxes)}`}`,
  );
}

{
  await tab.send("Emulation.setDeviceMetricsOverride", sizes[0]);
  await tab.send("Network.deleteCookies", { name: LAST_PACK_COOKIE, url: BASE });
  await load("/");
  await tab.js(`document.querySelector(".carousel-viewport").focus()`);
  await tab.send("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
  await tab.send("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
  await sleep(800);
  await tab.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await tab.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  const opened = await tab.waitFor(`location.pathname === ${JSON.stringify(`/packs/${packs[1].code}`)}`, 30_000);
  check("Back: the chosen pack's page opens", opened, await tab.js("location.pathname"));
  await sleep(1500);
  const elsewhere = packs[3] ?? packs[0];
  await tab.send("Network.setCookie", { name: LAST_PACK_COOKIE, value: elsewhere.code, url: BASE, path: "/" });
  await tab.js("history.back()");
  await tab.waitFor(`location.pathname === "/" && !!document.querySelector(".pack-info .pack-title")?.textContent.trim()`, 30_000);
  await sleep(1500);
  const back = await tab.js(`document.querySelector(".pack-info .pack-title").textContent.trim()`);
  check("Back: the main page opens on this tab's pack", back === packs[1].name, `${back}; another tab chose ${elsewhere.name}`);
}

{
  await tab.send("Emulation.setDeviceMetricsOverride", sizes[1]);
  await tab.send("Network.deleteCookies", { name: LAST_PACK_COOKIE, url: BASE });
  await load("/");
  const geometry = JSON.parse(
    await tab.js(`(() => {
      const view = document.querySelector(".carousel-viewport").getBoundingClientRect();
      return JSON.stringify({ step: document.querySelector(".carousel-step").getBoundingClientRect().width, x: view.left + view.width / 2, y: view.top + view.height / 2 });
    })()`),
  );
  const mouse = (type, x) =>
    tab.send("Input.dispatchMouseEvent", { type, x, y: geometry.y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
  await mouse("mousePressed", geometry.x);
  const to = geometry.x - geometry.step * 0.8;
  for (let i = 1; i <= 24; i++) {
    await mouse("mouseMoved", geometry.x - (geometry.step * 0.8 * i) / 24);
    await sleep(16);
  }
  const followed = await tab.js(
    `Number(/var\\(--step\\) \\* (-?[\\d.]+)\\)/.exec(document.querySelector(".carousel-item[data-pack='0']").style.transform)[1])`,
  );
  for (let i = 0; i < 6; i++) {
    await mouse("mouseMoved", to);
    await sleep(30);
  }
  await mouse("mouseReleased", to);
  await sleep(1500);
  const moved = followed * geometry.step;
  check(
    "desktop drag: the pack follows the pointer",
    Math.abs(moved + geometry.step * 0.8) <= 2,
    `step ${geometry.step} px, pointer moved ${-(geometry.step * 0.8).toFixed(1)} px, pack moved ${moved.toFixed(1)} px`,
  );
  const now = await tab.js(`document.querySelector(".pack-info .pack-title").textContent.trim()`);
  check("desktop drag: most of a step settles on the next pack", now === packs[1].name, now);
}

await tab.close();
chromium.stop();
console.log(failed ? `${failed} check(s) failed` : "all checks passed");
process.exit(failed ? 1 : 0);
