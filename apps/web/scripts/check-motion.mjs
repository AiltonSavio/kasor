// A real-browser check of the motion faults of the Seeker test of 2026-11-29 (ticket 52), at a phone size:
//   - a reload: the header's controls are drawn once, in their final place and look, from the first frame that has a header
//     (with a remembered wallet, and with none);
//   - a page change: still a View Transition that cross-fades the page, while the header has its own group in it, with no
//     animation, so it neither moves nor fades;
//   - the carousel: the chosen pack still bobs, and every position it takes is a whole number of device pixels (at a
//     part-pixel offset the browser redraws the pack blended between two rows of pixels, and its fine lines shimmer);
//   - WITH_RIP=1: a rip moves to the Card's address without a View Transition while the rip covers the window.
//
//   BASE_URL=http://localhost:3112 [WITH_RIP=1] [SHOT_DIR=<folder>] node scripts/check-motion.mjs
//
// Starts its own headless Chromium; the dev server must already be running. WITH_RIP=1 creates a throwaway devnet demo
// wallet in the script's own profile, takes the starter funds and rips the cheapest pack (needs a funded dev server, as
// check-dialogs.mjs WITH_WALLET=1 does). Exits 1 if any check fails.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { attachTab, sleep } from "./cdp.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:3112";
const SHOTS = process.env.SHOT_DIR;
const PORT = Number(process.env.CDP_PORT ?? 9447);
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const profile = mkdtempSync(join(tmpdir(), "motion-"));
const chrome = spawn(
  "chromium",
  ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "--no-first-run", "--disable-gpu", "about:blank"],
  { stdio: "ignore" },
);
process.on("exit", () => {
  chrome.kill();
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {}
});

let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};

for (let i = 0; i < 40; i++) {
  try {
    await fetch(`http://localhost:${PORT}/json`);
    break;
  } catch {
    await sleep(250);
  }
}
const tab = await attachTab(`http://localhost:${PORT}`, "about:blank");
await tab.send("Emulation.setDeviceMetricsOverride", { width: 400, height: 700, deviceScaleFactor: 3, mobile: true });
await tab.send("Emulation.setTouchEmulationEnabled", { enabled: true });
const shot = (name) => (SHOTS ? tab.shot(join(SHOTS, name)) : undefined);

// Runs in every document from its start. Every frame: what the header's controls are (where, what they say, their colours),
// kept when it differs from the frame before. Every View Transition: when it started, at which address, and whether the rip
// was on screen.
const WATCH = `(() => {
  if (window.__motion) return;
  const m = (window.__motion = { header: [], transitions: [], paths: [] });
  const controls = () => {
    const h = document.querySelector(".site-header");
    if (!h) return null;
    return [...h.querySelectorAll(".wordmark, .links > *, .btn.chip")]
      .filter((el) => getComputedStyle(el).display !== "none" && el.getBoundingClientRect().width > 0)
      .map((el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        const held = getComputedStyle(el, "::before").content;
        const text = (el.innerText.trim() || (held.startsWith('"') ? held.slice(1, -1) : "")).replace(/\\s+/g, " ");
        const icon = el.querySelector("svg");
        return { box: [r.left, r.top, r.width, r.height], text, look: [s.color, s.backgroundColor, s.borderTopColor, s.opacity, icon ? getComputedStyle(icon).visibility + " " + getComputedStyle(icon).color : ""].join(" | ") };
      });
  };
  let last = "";
  let lastPath = "";
  const frame = () => {
    const c = controls();
    const key = JSON.stringify(c);
    if (c && key !== last) {
      last = key;
      m.header.push({ t: Math.round(performance.now()), controls: c });
    }
    if (location.pathname !== lastPath) {
      lastPath = location.pathname;
      m.paths.push({ t: Math.round(performance.now()), path: lastPath, rip: !!document.querySelector(".rip3d") });
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  const start = document.startViewTransition?.bind(document);
  if (start)
    document.startViewTransition = (update) => {
      const entry = { t: Math.round(performance.now()), path: location.pathname, rip: !!document.querySelector(".rip3d") };
      m.transitions.push(entry);
      const transition = start(update);
      // while the transition runs: which of its parts animate, and how the header's own part is styled
      transition.ready.then(() => {
        const root = document.documentElement;
        entry.animated = [...new Set(document.getAnimations().map((a) => a.effect?.pseudoElement).filter(Boolean))];
        const part = (p) => getComputedStyle(root, p);
        entry.header = {
          name: getComputedStyle(document.querySelector(".site-header")).viewTransitionName,
          group: part("::view-transition-group(site-header)").animationName,
          old: part("::view-transition-old(site-header)").display,
          new: part("::view-transition-new(site-header)").animationName,
          newOpacity: part("::view-transition-new(site-header)").opacity,
        };
      }, () => undefined);
      return transition;
    };
})()`;
await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: WATCH });
const motion = async () => JSON.parse(await tab.js(`JSON.stringify(window.__motion)`));

/** The frames of a reload in which the header's controls differ from how they end: more than half a pixel, or another text or look. */
function unsettled(header) {
  if (header.length === 0) return [];
  const end = header.at(-1).controls;
  const same = (a, b) =>
    a.length === b.length &&
    a.every((c, i) => c.text === b[i].text && c.look === b[i].look && c.box.every((n, k) => Math.abs(n - b[i].box[k]) <= 0.5));
  return header.filter((f) => !same(f.controls, end));
}
const describe = (f) => `${f.t} ms: ${f.controls.map((c) => `"${c.text}" ${c.box.map((n) => n.toFixed(1)).join(",")}`).join("  ")}`;

async function reload(label, expectText) {
  await tab.send("Page.reload");
  await tab.waitFor(`!!document.querySelector(".site-header") && document.readyState === "complete"`);
  await sleep(3000);
  const { header } = await motion();
  const end = header.at(-1).controls.map((c) => c.text);
  check(`${label}: the header ends as ${expectText.join(", ")}`, expectText.every((t) => end.some((e) => e.includes(t))), end.join(" | "));
  const bad = unsettled(header);
  check(
    `${label}: the header's controls are in their final place and look from the first frame`,
    bad.length === 0,
    bad.length ? `${bad.length} frame(s) differ; first ${describe(bad[0])}; final ${describe(header.at(-1))}` : `${header.length} state(s) in 3 s`,
  );
}

/** The header's pixels on the Terms page (a plain background): as the server sent it, with the app's scripts kept from loading, or as the app leaves it. */
async function headerPixels(held) {
  await tab.send("Network.enable");
  await tab.send("Network.setBlockedURLs", { urls: held ? ["*.js", "*.js?*"] : [] });
  await tab.send("Page.navigate", { url: `${BASE}/terms` });
  await tab.waitFor(`!!document.querySelector(".site-header") && document.readyState === "complete"`);
  await tab.waitFor(held ? `document.fonts.status === "loaded"` : `document.fonts.status === "loaded" && !document.querySelector(".site-header .header-hold")`);
  await sleep(500);
  const box = await tab.js(`(() => { const r = document.querySelector(".site-header").getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height, scale: 1 }; })()`);
  const { data } = await tab.send("Page.captureScreenshot", { format: "png", clip: box });
  await tab.send("Network.setBlockedURLs", { urls: [] });
  return data;
}
async function heldIsFinal(label, file) {
  const held = await headerPixels(true);
  const final = await headerPixels(false);
  if (SHOTS) {
    writeFileSync(join(SHOTS, `${file}-held.png`), Buffer.from(held, "base64"));
    writeFileSync(join(SHOTS, `${file}-final.png`), Buffer.from(final, "base64"));
  }
  check(`${label}: the header the server sends is, pixel for pixel, the header the app leaves`, held === final);
}

// ---- a reload with no wallet ----
await tab.send("Page.navigate", { url: `${BASE}/` });
await tab.waitFor(`!!document.querySelector(".pack-title")`, 60_000);
await reload("reload, no wallet", ["Connect wallet"]);
await shot("reload-no-wallet.png");
await heldIsFinal("first paint, no wallet", "header-no-wallet");
await tab.send("Page.navigate", { url: `${BASE}/` });
await tab.waitFor(`!!document.querySelector(".pack-title")`, 60_000);

// ---- a reload with a remembered wallet: a throwaway demo wallet made in this profile ----
await tab.js(`localStorage.setItem("card-margin:wallet", "demo"); localStorage.setItem("card-margin:demo-wallet", JSON.stringify(Array.from(crypto.getRandomValues(new Uint8Array(32))))); 1`);
await tab.send("Page.reload");
check("the remembered demo wallet comes back", await tab.waitFor(`!!document.querySelector(".site-header .account-menu")`, 30_000));
await reload("reload, remembered wallet", ["Your Cards", "…"]);
await shot("reload-wallet.png");
await heldIsFinal("first paint, remembered wallet", "header-wallet");
await tab.send("Page.navigate", { url: `${BASE}/` });
await tab.waitFor(`!!document.querySelector(".site-header .account-menu")`, 30_000);

// ---- three page changes: the page cross-fades, the header stands still ----
const changes = [
  ["to Your Cards", `document.querySelector(".site-header a.header-cards")`, "/cards"],
  ["back to the packs", `document.querySelector(".site-header a.wordmark")`, "/"],
  ["to Your Cards again", `document.querySelector(".site-header a.header-cards")`, "/cards"],
];
// each page is compiled before the change is timed (a dev server compiles a page on its first request)
await fetch(`${BASE}/cards`).catch(() => undefined);
for (const [label, link, path] of changes) {
  const before = (await motion()).transitions.length;
  await tab.tap(link);
  const arrived = await tab.waitFor(`location.pathname === ${JSON.stringify(path)} && !document.documentElement.dataset.vt`, 20_000);
  await sleep(300);
  const { transitions, header } = await motion();
  const t = transitions[before];
  check(`page change ${label}: arrives`, arrived);
  check(`page change ${label}: is a View Transition that cross-fades the page`, !!t && (t.animated ?? []).some((p) => p.includes("(root)")), JSON.stringify(t?.animated));
  check(
    `page change ${label}: the header has its own part in it, with no animation`,
    t?.header?.name === "site-header" && t.header.group === "none" && t.header.new === "none" && t.header.old === "none" && t.header.newOpacity === "1" && !(t.animated ?? []).some((p) => p.includes("site-header")),
    JSON.stringify(t?.header),
  );
  const bad = unsettled(header.filter((f) => f.t >= (t?.t ?? 0)));
  check(`page change ${label}: the header's controls keep their place and look`, bad.length === 0, bad.length ? `first ${describe(bad[0])}` : "");
}

// ---- the carousel: the chosen pack bobs by whole device pixels ----
await tab.send("Page.navigate", { url: `${BASE}/` });
await tab.waitFor(`!!document.querySelector(".carousel-item .pack-lift.selected .pack-float")`, 60_000);
await sleep(800);
const bob = await tab.js(`new Promise((resolve) => {
  const pack = document.querySelector(".carousel-item .pack-lift.selected .pack-float");
  const seen = new Set();
  const end = performance.now() + 4500;
  const frame = () => {
    const t = getComputedStyle(pack).transform;
    seen.add(t === "none" ? 0 : new DOMMatrix(t).m42 * devicePixelRatio);
    performance.now() < end ? requestAnimationFrame(frame) : resolve([...seen]);
  };
  requestAnimationFrame(frame);
})`);
const offGrid = bob.filter((y) => Math.abs(y - Math.round(y)) > 0.02);
check("carousel: the chosen pack bobs", Math.max(...bob) - Math.min(...bob) >= 10, `${bob.length} positions over ${(Math.max(...bob) - Math.min(...bob)).toFixed(1)} device px`);
check("carousel: every position of the bob is a whole number of device pixels", offGrid.length === 0, offGrid.length ? `${offGrid.length} of ${bob.length} are not, for example ${offGrid.slice(0, 4).map((y) => y.toFixed(2)).join(", ")}` : `${bob.length} positions`);
const names = (reduced) => `JSON.stringify({ off: [...document.querySelectorAll(".off-stage .pack-float")].map((p) => getComputedStyle(p).animationName), chosen: getComputedStyle(document.querySelector(".carousel-item .pack-lift.selected .pack-float")).animationName, reduced: ${reduced} })`;
const moving = JSON.parse(await tab.js(names(false)));
check("carousel: a pack out of sight does not float", moving.off.length > 0 && moving.off.every((n) => n === "none") && moving.chosen !== "none", JSON.stringify(moving));
await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
await sleep(300);
const reduced = JSON.parse(await tab.js(names(true)));
check("carousel: no pack floats under reduced motion", reduced.chosen === "none", JSON.stringify(reduced));
await tab.send("Emulation.setEmulatedMedia", { features: [] });

// ---- a rip: the address changes to the Card's while the rip covers the window, with no View Transition ----
if (process.env.WITH_RIP) {
  await tab.js(`localStorage.removeItem("card-margin:wallet"); localStorage.removeItem("card-margin:demo-wallet"); localStorage.setItem("card-margin:guide-seen", "1"); 1`);
  await tab.send("Page.navigate", { url: `${BASE}/` });
  await tab.waitFor(`!!document.querySelector(".pack-title")`, 60_000);
  // the real Connect wallet button, not the held one of the first moments
  await tab.waitFor(`document.querySelector(".site-header button.btn.chip:not(.header-cards)")?.textContent === "Connect wallet"`);
  await tab.js(`document.querySelector(".site-header button.btn.chip:not(.header-cards)").click()`);
  await tab.waitFor(`[...document.querySelectorAll("dialog[open] .btn")].some((b) => b.textContent.includes("demo wallet"))`);
  await tab.js(`[...document.querySelectorAll("dialog[open] .btn")].find((b) => b.textContent.includes("demo wallet")).click()`);
  // funded when the wallet is connected and the chosen pack can be ripped: Rip names its price, no longer what is missing
  const funded = `(() => { const rip = document.querySelector(".btn.rip"); return !!document.querySelector(".site-header .account-menu") && !!rip && !rip.disabled && /^Rip/.test(rip.textContent.trim()); })()`;
  await tab.waitFor(`${funded} || !!document.querySelector(".error")`, 90_000);
  const hasFunds = await tab.js(funded);
  check("rip: the demo wallet gets starter funds", hasFunds, hasFunds ? "" : await tab.js(`document.querySelector(".error")?.textContent ?? "no funds after 90 s"`));
  if (!hasFunds) {
    console.log("\nthe rip was not checked: it needs starter funds");
    process.exit(1);
  }
  // The cheapest pack: the carousel is stepped until Rip names the lowest price on offer. Collector Crypt can refuse a pack
  // (sold out, paused); the app then takes it off the list, and the next cheapest is tried.
  const pickCheapest = `(async () => {
    const view = document.querySelector(".carousel-viewport");
    const max = Number(view.getAttribute("aria-valuemax"));
    const price = () => Number((document.querySelector(".btn.rip").textContent.match(/[$]([0-9,]+)/) ?? [])[1]?.replace(/,/g, "") ?? Infinity);
    const key = (k) => view.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
    const wait = () => new Promise((r) => setTimeout(r, 120));
    key("Home"); await wait();
    let best = { price: price(), at: 0 };
    for (let i = 1; i < max; i++) { key("ArrowRight"); await wait(); if (price() < best.price) best = { price: price(), at: i }; }
    key("Home"); await wait();
    for (let i = 0; i < best.at; i++) { key("ArrowRight"); await wait(); }
    return best.price;
  })()`;
  let before = 0;
  let landed = false;
  for (let attempt = 1; attempt <= 3 && !landed; attempt++) {
    const cheapest = await tab.js(pickCheapest);
    await sleep(1200);
    before = (await motion()).transitions.length;
    await tab.js(`document.querySelector(".btn.rip").click()`);
    const covered = await tab.waitFor(`!!document.querySelector(".rip3d")`, 20_000);
    check(`rip: the $${cheapest} pack's rip covers the window`, covered);
    // either the Card arrives, or the pack is refused and the rip ends on the pack screen
    await tab.waitFor(`location.pathname.startsWith("/cards/") || !document.querySelector(".rip3d")`, 120_000);
    landed = await tab.js(`location.pathname.startsWith("/cards/")`);
    if (!landed) {
      console.log(`      the $${cheapest} pack was refused: ${await tab.js(`document.querySelector(".error")?.textContent ?? "no reason shown"`)}`);
      await sleep(2500);
    }
  }
  check("rip: the address changes to the Card's", landed);
  await sleep(1500);
  await shot("rip-after-address-change.png");
  const { transitions, paths } = await motion();
  const move = paths.find((p) => p.path.startsWith("/cards/"));
  check("rip: the rip is still on screen when the address changes", !!move?.rip, JSON.stringify(move));
  const during = transitions.slice(before).filter((t) => t.rip);
  check("rip: no View Transition starts while the rip is on screen", during.length === 0, JSON.stringify(during.map((t) => ({ t: t.t, path: t.path, animated: t.animated }))));
}

console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
