// A real-browser check of the motion faults of the Seeker test of 2026-11-29 (ticket 52), at a phone size:
//   - a reload: the header's controls are drawn once, in their final place and look, from the first frame that has a header
//     (with a remembered wallet, and with none);
//   - a page change: still a View Transition that cross-fades the page, while the header has its own group in it, with no
//     animation, so it neither moves nor fades;
//   - the carousel: the chosen pack still bobs, and every position it takes is a whole number of device pixels (at a
//     part-pixel offset the browser redraws the pack blended between two rows of pixels, and its fine lines shimmer);
//   - the light sweep (ticket 101): on the packs screen one main action sweeps (Rip) and its foil moves, and is flat under an
//     open dialog; the pack page's Rip and the Card's Borrow each sweep alone on their screen, a market's chance sweeps on its screen and the bet sheet's Place bet over it; on /dev/screens/sweep a disabled and a busy button are flat, the market's chance moves, and under reduced
//     motion both hold a still frame;
//   - WITH_RIP=1: a rip moves to the Card's address without a View Transition while the rip covers the window.
//   - RIP_STAGE=1 (ticket 64, on the dev rip screen, no purchase): at 1440x900 and 390x844 the stage covers the window with the
//     art drawn for its shape while the Pack waits; after the burst, and after Skip, the stage layer is blurred and the Card's
//     layer (the 3D canvas and its words) is not; the words reach 4.5:1 against the blurred stage behind them; reduced motion
//     gets the blurred stage without its fade; at the glow's peak the window does not flash.
//
//   BASE_URL=http://localhost:3112 [WITH_RIP=1] [RIP_STAGE=1] [SHOT_DIR=<folder>] node scripts/check-motion.mjs
//
// Starts its own headless Chromium; the dev server must already be running. WITH_RIP=1 creates a throwaway devnet demo
// wallet in the script's own profile, takes the starter funds and rips the cheapest pack (needs a funded dev server, as
// check-dialogs.mjs WITH_WALLET=1 does). Exits 1 if any check fails.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { attachTab, openTab, sleep, startChromium } from "./cdp.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:3112";
const SHOTS = process.env.SHOT_DIR;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const chromium = await startChromium({ name: "motion" });

let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};

const tab = await attachTab(chromium.cdpUrl, "about:blank");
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
        entry.tabbar = {
          name: getComputedStyle(document.querySelector(".tabbar")).viewTransitionName,
          group: part("::view-transition-group(tabbar)").animationName,
          old: part("::view-transition-old(tabbar)").display,
          new: part("::view-transition-new(tabbar)").animationName,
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
await reload("reload, remembered wallet", ["…"]);
await shot("reload-wallet.png");
await heldIsFinal("first paint, remembered wallet", "header-wallet");
await tab.send("Page.navigate", { url: `${BASE}/` });
await tab.waitFor(`!!document.querySelector(".site-header .account-menu")`, 30_000);

// ---- three page changes: the page cross-fades, the header stands still ----
const changes = [
  ["to Your Cards", `document.querySelector('.tabbar a[href="/cards"]')`, "/cards"],
  ["back to the packs", `document.querySelector(".site-header a.wordmark")`, "/"],
  ["to Predictions", `document.querySelector('.tabbar a[href="/predictions"]')`, "/predictions"],
  ["to Your Cards again", `document.querySelector('.tabbar a[href="/cards"]')`, "/cards"],
];
// each page is compiled before the change is timed (a dev server compiles a page on its first request)
await fetch(`${BASE}/cards`).catch(() => undefined);
await fetch(`${BASE}/predictions`).catch(() => undefined);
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
  check(
    `page change ${label}: the tab bar has its own part in it, with no animation`,
    t?.tabbar?.name === "tabbar" && t.tabbar.group === "none" && t.tabbar.new === "none" && t.tabbar.old === "none" && !(t.animated ?? []).some((p) => p.includes("tabbar")),
    JSON.stringify(t?.tabbar),
  );
  const marked = await tab.js(`[...document.querySelectorAll(".tabbar a[aria-current]")].map((a) => a.getAttribute("href")).join()`);
  check(`page change ${label}: the tab bar marks where the Player is`, marked === path, marked);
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

// ---- the light sweep (ticket 101): the one main action moves; disabled, busy and reduced motion hold still ----
// What each sweep shows now: its foil's transform (a button) or its background's position (words), and whether it runs.
const SWEEPS = `JSON.stringify([...document.querySelectorAll(".btn.primary.sweep, .sweep-text")]
  .filter((el) => el.getClientRects().length > 0 && el.getBoundingClientRect().bottom > 0 && el.getBoundingClientRect().top < innerHeight)
  .map((el) => {
    const words = el.classList.contains("sweep-text");
    const s = getComputedStyle(el, words ? null : "::before");
    return { label: el.textContent.trim(), words, foil: words || s.content !== "none", at: words ? s.backgroundPosition : s.transform, state: s.animationPlayState, name: s.animationName };
  }))`;
const sweepsOver = async (ms) => {
  const a = JSON.parse(await tab.js(SWEEPS));
  await sleep(ms);
  const b = JSON.parse(await tab.js(SWEEPS));
  return a.map((s, i) => ({ ...s, moved: s.at !== b[i]?.at }));
};
const list = (sweeps) => sweeps.map((s) => `"${s.label}" ${s.moved ? "moves" : "still"}${s.foil ? "" : " (flat)"}`).join(", ");

await tab.js(`localStorage.removeItem("card-margin:wallet"); localStorage.removeItem("card-margin:demo-wallet"); 1`);
await tab.send("Page.navigate", { url: `${BASE}/` });
await tab.waitFor(`!!document.querySelector(".btn.rip") && document.querySelector(".site-header button.btn.chip")?.textContent === "Connect wallet"`, 60_000);
await sleep(500);
let home = await sweepsOver(700);
check("sweep, packs: one main action sweeps, and it is Rip", home.length === 1 && /^Rip/.test(home[0].label), list(home));
check("sweep, packs: Rip's foil moves", home.length === 1 && home[0].moved && home[0].name === "sweep-foil", JSON.stringify(home[0]));
await shot("sweep-packs.png");
// a dialog over the page: the page's sweep holds still under it
await tab.js(`document.querySelector(".site-header button.btn.chip").click()`);
await tab.waitFor(`!!document.querySelector("dialog[open]")`);
await sleep(300);
const under = await sweepsOver(700);
check("sweep, packs: under an open dialog, Rip is flat (the dialog takes the sweep)", under.length === 1 && !under[0].foil, list(under));
await tab.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
await tab.waitFor(`!document.querySelector("dialog[open]")`);
await sleep(300);
home = await sweepsOver(700);
check("sweep, packs: the dialog closed, Rip's foil moves again", home.length === 1 && home[0].moved, list(home));

// the other main actions, each alone on its screen
for (const [label, path, wanted] of [
  ["pack page", "/packs/pokemon_25", /^Rip/],
  ["Card", "/dev/screens/owned", /^Borrow/],
]) {
  await tab.send("Page.navigate", { url: `${BASE}${path}` });
  const shown = `[...document.querySelectorAll(".btn.primary.sweep:not(:disabled)")].find((b) => b.getClientRects().length)`;
  if (!(await tab.waitFor(`!!${shown}`, 60_000))) {
    check(`sweep, ${label}: its main action is shown`, false, path);
    continue;
  }
  await tab.js(`${shown}.scrollIntoView({ block: "center" }); 1`);
  await sleep(500);
  const seen = await sweepsOver(700);
  check(`sweep, ${label}: one main action sweeps, and it moves`, seen.length === 1 && wanted.test(seen[0].label) && seen[0].foil && seen[0].moved, list(seen));
}

// a market's own screen (ticket 99): its chance is the one sweep; with the bet sheet open, Place bet sweeps and the chance
// under the sheet holds still
await tab.send("Page.navigate", { url: `${BASE}/dev/screens/market` });
if (await tab.waitFor(`!!document.querySelector(".ms-chance .sweep-text")`, 60_000)) {
  await sleep(500);
  const market = await sweepsOver(700);
  check("sweep, market: the chance is the one sweep, and it moves", market.length === 1 && market[0].words && market[0].moved, list(market));
} else check("sweep, market: the chance is shown", false);
await tab.send("Page.navigate", { url: `${BASE}/dev/screens/market-sheet` });
if (await tab.waitFor(`!!document.querySelector("dialog[open] .btn.primary.sweep:not(:disabled)")`, 60_000)) {
  await sleep(700);
  const sheet = await sweepsOver(700);
  const place = sheet.find((s) => /^Place bet/.test(s.label));
  const chance = sheet.find((s) => s.words);
  check("sweep, bet sheet: Place bet sweeps and moves", !!place?.foil && !!place?.moved, list(sheet));
  check("sweep, bet sheet: the chance under the sheet holds still", !chance || !chance.moved, list(sheet));
} else check("sweep, bet sheet: Place bet is shown", false);

await tab.send("Page.navigate", { url: `${BASE}/dev/screens/sweep` });
await tab.waitFor(`!!document.querySelector(".sweep-text")`, 60_000);
await sleep(500);
const gallery = await sweepsOver(700);
const [rest, disabled, busy, chance] = gallery;
check("sweep, gallery: a main action at rest moves", !!rest?.foil && rest.moved, list(gallery));
check("sweep, gallery: a disabled and a busy one are flat and still", !!disabled && !!busy && !disabled.foil && !busy.foil, list(gallery));
check("sweep, gallery: the market's chance moves", !!chance?.words && chance.moved && chance.name === "sweep-foil-text", list(gallery));
await shot("sweep-gallery.png");
await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
await sleep(300);
const still = await sweepsOver(700);
check("sweep, reduced motion: the button and the words hold a still frame", still.length === 4 && still.every((s) => !s.moved && s.name === "none"), list(still));
check("sweep, reduced motion: the button's foil is still drawn", still[0]?.foil === true && still[0].at !== "none", JSON.stringify(still[0]));
await shot("sweep-gallery-reduced.png");
await tab.send("Emulation.setEmulatedMedia", { features: [] });

// ---- a rip: the address changes to the Card's while the rip covers the window, with no View Transition ----
if (process.env.WITH_RIP) {
  await tab.js(`localStorage.removeItem("card-margin:wallet"); localStorage.removeItem("card-margin:demo-wallet"); localStorage.setItem("card-margin:guide-seen", "1"); 1`);
  await tab.send("Page.navigate", { url: `${BASE}/` });
  await tab.waitFor(`!!document.querySelector(".pack-title")`, 60_000);
  // the real Connect wallet button, not the held one of the first moments
  await tab.waitFor(`document.querySelector(".site-header button.btn.chip")?.textContent === "Connect wallet"`);
  await tab.js(`document.querySelector(".site-header button.btn.chip").click()`);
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

// ---- the rip's stage (ticket 64): wide art on a wide window, and the stage blurred behind the Card once the pack bursts ----
if (process.env.RIP_STAGE) {
  const STAGE = `(() => {
    const frame = (look) => document.querySelector(".rip3d-door-frame." + look);
    const sharp = frame("sharp").getBoundingClientRect();
    const blurred = frame("blurred");
    return {
      covers: sharp.left <= 0 && sharp.top <= 0 && sharp.right >= innerWidth && sharp.bottom >= innerHeight,
      box: [sharp.left, sharp.top, sharp.width, sharp.height].map(Math.round),
      door: frame("sharp").querySelector("img").getAttribute("src"),
      blurredDoor: blurred.querySelector("img").getAttribute("src"),
      blurredOpacity: Number(getComputedStyle(blurred).opacity),
      blurred: document.querySelector(".rip3d-backdrop").classList.contains("blurred"),
      // the Card's layer: nothing between it and the window blurs or dims it
      cardLayer: [document.querySelector(".rip3d canvas"), document.querySelector(".rip3d-details")].flatMap((el) => {
        const out = [];
        for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
          const c = getComputedStyle(n);
          if (c.filter !== "none" || c.backdropFilter !== "none" || Number(c.opacity) < 1) out.push(n.className + " " + c.filter + " " + c.opacity);
        }
        return out;
      }),
    };
  })()`;
  const luminance = ([r, g, b]) => {
    const lin = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  };
  const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  const rgb = (css) => css.match(/[\d.]+/g).slice(0, 3).map(Number);

  async function ripStage(view, { wide, skip = false, reduced = false }) {
    const name = `${view.width}x${view.height}${skip ? " skip" : ""}${reduced ? " reduced" : ""}`;
    // a Rare pull: the darkest tier colour, the hardest detail word to read
    const url = `${BASE}/dev/rip3d?bar=0&pack=100&rarity=Rare${reduced ? "&motion=reduce" : "&manual=1"}`;
    const t = await openTab(chromium.cdpUrl, "about:blank");
    await t.send("Emulation.setDeviceMetricsOverride", { ...view, deviceScaleFactor: 1, mobile: view.width < 600 });
    await t.send("Page.navigate", { url });
    if (!(await t.waitFor(`!!document.querySelector(".rip3d-dev-rest .btn")`, 90_000))) {
      check(`rip stage ${name}: the dev rip screen opens`, false);
      return t.close();
    }
    await sleep(2000);
    // the blurred stage's opacity in the frame the stage blurs: 1 when it shows at once (reduced motion, Skip), 0 when it fades
    await t.js(`new MutationObserver((_, o) => {
      const b = document.querySelector(".rip3d-backdrop");
      if (b?.classList.contains("blurred")) { window.__blurredOpacity = getComputedStyle(document.querySelector(".rip3d-door-frame.blurred")).opacity; o.disconnect(); }
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["class"] })`);
    await t.js(`document.querySelector(".rip3d-dev-rest .btn").click()`);
    const advance = async (ms) => {
      for (let i = 0; i < ms / 16; i++) await t.js(`window.__rip3d.advance(16)`);
    };
    if (reduced) {
      await t.waitFor(`!!document.querySelector(".rip3d-open") && !document.querySelector(".rip3d-open").disabled`, 30_000);
      const waiting = JSON.parse(await t.js(`JSON.stringify(${STAGE})`));
      check(`rip stage ${name}: the stage covers the window while the Pack waits`, waiting.covers, JSON.stringify(waiting.box));
      await t.js(`document.querySelector(".rip3d-open").click()`);
      const seen = await t.waitFor(`window.__blurredOpacity !== undefined`, 15_000, 10);
      const at = await t.js(`window.__blurredOpacity`);
      check(`rip stage ${name}: the blurred stage shows at once, with no fade`, seen && Number(at) === 1, `opacity ${at} in the frame it blurred`);
      return t.close();
    }
    if (!(await t.waitFor(`!!window.__rip3d?.advance`, 90_000))) {
      check(`rip stage ${name}: the 3D rip starts`, false);
      return t.close();
    }
    for (let i = 0; i < 60 && !(await t.js(`!!document.querySelector(".rip3d-hint")`)); i++) await advance(160);
    const waiting = JSON.parse(await t.js(`JSON.stringify(${STAGE})`));
    if (SHOTS) await t.shot(join(SHOTS, `rip-stage-${name.replace(/ /g, "-")}-waiting.png`));
    check(`rip stage ${name}: the stage covers the window while the Pack waits`, waiting.covers, JSON.stringify(waiting.box));
    check(`rip stage ${name}: the ${wide ? "wide" : "portrait"} art is drawn`, wide === waiting.door.includes("-wide"), waiting.door);
    check(`rip stage ${name}: the stage is sharp while the Pack waits`, !waiting.blurred && waiting.blurredOpacity === 0, JSON.stringify(waiting));
    // let the Card's image load, then tear (or Skip) and play past the burst and the fade
    await sleep(3000);
    if (skip) await t.js(`document.querySelector(".rip3d-skip").click()`);
    else await t.js(`window.__rip3d.rip()`);
    if (!skip) {
      // the glow's peak (2.9 s after the tear): the window as the Player sees it does not flash (Ailton, 2026-11-30: "the white blink")
      // (the clock holds just before the burst until the Card's image is in: a cap, not a hang)
      for (let i = 0; i < 2000 && (await t.js(`window.__rip3d.scene.elapsedAfterTear`)) < 2900; i++) await advance(16);
      // the held clock draws no new frame by itself: give the browser time to paint the last one before reading it
      await sleep(250);
      const { data } = await t.send("Page.captureScreenshot", { format: "png" });
      const { data: px, info } = await sharp(Buffer.from(data, "base64")).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      // the old flash was tinted with the pack's band (pale blue on the $100 pack), so count bright pixels, not pure white ones
      let bright = 0;
      for (let i = 0; i < px.length; i += info.channels) if (luminance([px[i], px[i + 1], px[i + 2]]) > 0.5) bright++;
      const share = bright / (px.length / info.channels);
      check(`rip stage ${name}: no flash at the glow's peak`, share < 0.25, `${(share * 100).toFixed(1)}% of the window bright`);
    }
    // play frame by frame until the stage blurs, then hold the clock (the overlay stays) while its CSS fade runs
    const blurred = `!!document.querySelector(".rip3d-backdrop.blurred")`;
    for (let i = 0; i < 400 && !(await t.js(blurred)); i++) await advance(16);
    await t.waitFor(`getComputedStyle(document.querySelector(".rip3d-door-frame.blurred")).opacity === "1"`, 3000, 50);
    const after = JSON.parse(await t.js(`JSON.stringify(${STAGE})`));
    if (SHOTS) await t.shot(join(SHOTS, `rip-stage-${name.replace(/ /g, "-")}-burst.png`));
    check(`rip stage ${name}: after the burst the stage is blurred`, after.blurred && after.blurredOpacity === 1 && after.blurredDoor.includes("-blur"), JSON.stringify({ blurred: after.blurred, opacity: after.blurredOpacity, door: after.blurredDoor }));
    check(`rip stage ${name}: the Card's layer is not blurred or dimmed`, after.cardLayer.length === 0, after.cardLayer.join("; "));
    if (skip) {
      // Skip hands the Card over at once: the stage must already be blurred in the frame it blurs, not fading in under the hand-over
      const at = await t.js(`window.__blurredOpacity`);
      check(`rip stage ${name}: Skip shows the blurred stage at once`, Number(at) === 1, `opacity ${at} in the frame it blurred`);
    } else {
      // each detail word fully in (it rises out of a blur for 380 ms), then the words against what is behind them: the stage
      // under the words' box, with the words hidden
      const shown = `[...document.querySelectorAll(".rip3d-detail")].findIndex((n) => !n.hidden)`;
      const count = await t.js(`document.querySelectorAll(".rip3d-detail").length`);
      for (let word = 0; word < count; word++) {
        for (let i = 0; i < 60 && (await t.js(shown)) !== word; i++) await advance(48);
        await advance(480);
        const words = JSON.parse(await t.js(`JSON.stringify((() => {
          const d = [...document.querySelectorAll(".rip3d-detail")].find((n) => !n.hidden);
          const label = d.querySelector(".rip3d-detail-label"), value = d.querySelector(".rip3d-detail-value");
          const r = d.getBoundingClientRect();
          d.style.visibility = "hidden";
          return { name: label.textContent, box: { x: r.left, y: r.top, width: r.width, height: r.height, scale: 1 }, label: getComputedStyle(label).color, value: getComputedStyle(value).color };
        })())`));
        const { data } = await t.send("Page.captureScreenshot", { format: "png", clip: words.box });
        await t.js(`document.querySelector(".rip3d-detail:not([hidden])").style.visibility = ""`);
        const { data: px, info } = await sharp(Buffer.from(data, "base64")).removeAlpha().raw().toBuffer({ resolveWithObject: true });
        const lums = [];
        for (let i = 0; i < px.length; i += info.channels) lums.push(luminance([px[i], px[i + 1], px[i + 2]]));
        lums.sort((a, b) => a - b);
        const behind = lums[Math.floor(lums.length * 0.98)];
        for (const [part, color] of [["label", words.label], ["value", words.value]]) {
          const c = contrast(luminance(rgb(color)), behind);
          check(`rip stage ${name}: the ${words.name} ${part} reaches 4.5:1 against the stage`, c >= 4.5, `${c.toFixed(2)}:1 (${color} over the brightest 2% of the stage behind it)`);
        }
      }
    }
    await t.close();
  }

  await ripStage({ width: 1440, height: 900 }, { wide: true });
  await ripStage({ width: 390, height: 844 }, { wide: false });
  await ripStage({ width: 1440, height: 900 }, { wide: true, skip: true });
  await ripStage({ width: 390, height: 844 }, { wide: false, reduced: true });
}

console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
