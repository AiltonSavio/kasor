// A real-browser check that the main page's first paint is its settled page (ticket 59): from the first frame that draws the
// pack's title, the title and the Rip button keep their box and their words until the page has settled, with the browser's
// cache cold (a fresh profile) and warm (a reload), at a phone size and at 1440x900. The first frame must already be the real
// pack, never the skeleton, and the chosen pack must stand in the middle of the carousel before the page's code has run.
//
// Then the Player's own choice: with the last-pack cookie naming another pack, and with `?c=<chip>`, the first frame already
// shows that pack and nothing changes after hydration.
//
//   BASE_URL=http://localhost:3112 [SHOT_DIR=<folder>] node scripts/check-first-paint.mjs
//
// The dev server must already be running and must have read the pack list once (a cold server shows the skeleton, by design):
// the script asks `/api/packs` first. Starts its own headless Chromium. Exits 1 if any check fails.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { attachTab, sleep, startChromium } from "./cdp.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:3112";
const SHOTS = process.env.SHOT_DIR;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
/** How long after the load event the page is taken as settled: the pack list, the wallet and the balance have answered. */
const SETTLE_MS = Number(process.env.SETTLE_MS ?? 5000);
const LAST_PACK_COOKIE = "card-margin-pack";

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

const chromium = await startChromium({ name: "first-paint" });
const tab = await attachTab(chromium.cdpUrl, "about:blank");
await tab.send("Network.enable");

// Runs in every document from its start. Every frame: the title's and the Rip button's boxes and words, whether the skeleton is
// up, and where the chosen pack stands; a frame is kept when it differs from the one before.
const WATCH = `(() => {
  if (window.__paint) return;
  const p = (window.__paint = { frames: [] });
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

/** Loads `path` and returns the recorded frames once the page has settled. */
async function load(path) {
  const loaded = new Promise((resolve) => tab.on((m) => m.method === "Page.loadEventFired" && resolve()));
  await tab.send("Page.navigate", { url: `${BASE}${path}` });
  await loaded;
  await sleep(SETTLE_MS);
  return tab.js("window.__paint.frames");
}

function checkRun(label, frames, expect = {}) {
  const first = frames[0];
  const settled = frames.at(-1);
  if (!first) return check(`${label}: a title is drawn`, false, "no frame had a title");
  check(`${label}: the first frame with a title is the real pack, not the skeleton`, !first.skeleton);
  check(
    `${label}: the title keeps its box and its words from first paint to settled`,
    sameBox(first.title, settled.title) && first.titleText === settled.titleText,
    `first ${JSON.stringify(first.title)} "${first.titleText}", settled ${JSON.stringify(settled.title)} "${settled.titleText}"`,
  );
  check(
    `${label}: the Rip button keeps its box`,
    sameBox(first.rip, settled.rip),
    `first ${JSON.stringify(first.rip)}, settled ${JSON.stringify(settled.rip)}`,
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

// The Player's own choice: the last pack in the cookie, and a chip in the address.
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
  // a last pack outside the chip: the chip's first pack
  await tab.send("Network.setCookie", { name: LAST_PACK_COOKIE, value: away.code, url: BASE, path: "/" });
  checkRun(`?c=${chip} with ${away.code} (another chip) in the cookie`, await load(`/?c=${chip}`), { title: inChip[0].name });
}

await tab.close();
chromium.stop();
console.log(failed ? `${failed} check(s) failed` : "all checks passed");
process.exit(failed ? 1 : 0);
