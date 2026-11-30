// Where the time goes between pressing Rip and the Card standing on its own screen, measured in a real browser: a phone's
// Chrome over adb, or a headless Chromium. It buys one pack with the browser's demo wallet (devnet USDC), tears it as soon as
// the pack can be torn, and reports each wait apart: the payment's confirmation, the Card's data, the Card's screen, the
// texture, the animation, with the frame gaps of the opening screen.
//
//   adb forward tcp:9444 localabstract:chrome_devtools_remote
//   [PHONE=1] CDP_URL=http://localhost:9444 BASE_URL=https://<host>:<port> [PACK=eionepiece_25] [OUT=<file.json>] [SHOT=<file.png>] \
//     [HOW=tap|swipe|skip] node scripts/profile-rip.mjs
//
// CDP_URL names the browser to drive and is required; a phone's browser is driven only with PHONE=1, after taking the phone.
// HOW is how the pack is opened once it asks to be: a tap on it (the default), a swipe along its dotted line, or Skip;
// TEAR_AFTER_MS (default 300) is how long after it asks.
//
// It works on any build: the waits are read from the page's own requests and from what is on the screen. A build that
// marks its stages (`window.__ripTiming`, src/lib/ripTiming.ts) has those marks reported beside them.
// The browser must already hold a demo wallet with enough devnet USDC (the app makes one from Connect wallet).
import { writeFileSync } from "node:fs";
import { openTab, sleep } from "./cdp.mjs";

// The browser to drive is named, never guessed: a default port may be an `adb forward` to someone's phone. A phone's browser
// is driven only with PHONE=1, after taking the phone (`phone-take`).
if (!process.env.CDP_URL) {
  console.error("profile-rip: set CDP_URL to the DevTools address of the browser to drive (see the header of this file)");
  process.exit(2);
}
const CDP = process.env.CDP_URL;
{
  const version = await (await fetch(`${CDP}/json/version`)).json();
  console.log(`profile-rip: driving ${version.Browser} at ${CDP}`);
  if (/Android/i.test(version["User-Agent"] ?? "") && process.env.PHONE !== "1") {
    console.error("profile-rip: that is a phone's browser; take the phone first and run again with PHONE=1");
    process.exit(2);
  }
}
const BASE = process.env.BASE_URL ?? "http://localhost:3111";
const PACK = process.env.PACK ?? "eionepiece_25";
const TEAR = process.env.TEAR !== "0";
const HOW = process.env.HOW ?? "tap";

const tab = await openTab(CDP, `${BASE}/packs/${PACK}`);
const { js, waitFor, tap, button, shot } = tab;
// The pack's page has a Rip button for each layout; the one on screen is the one a Player presses.
const RIP = `[...document.querySelectorAll(".btn.primary.rip")].find((b) => b.getBoundingClientRect().width > 0)`;
const fail = async (why) => {
  console.error(`profile-rip: ${why}`);
  await tab.close();
  process.exit(1);
};

// funded: Rip names its price and can be pressed (the devnet strip no longer prints the balance)
if (!(await waitFor(`(() => { const b = ${RIP}; return !!b && !b.disabled && /^Rip/.test(b.textContent.trim()); })()`, 90_000))) {
  await fail("the pack's page did not offer Rip (is a funded demo wallet connected in this browser?)");
}
// the guide of a first purchase is not what is measured
await js(`localStorage.setItem("card-margin:guide-seen", "1")`);
if (!(await waitFor(`(() => { const b = ${RIP}; return b && !b.disabled && /Rip/.test(b.textContent); })()`, 30_000))) {
  await fail(`Rip cannot be pressed: ${await js(`${RIP}?.textContent`)}`);
}
// let the pack's page finish what it loads by itself (the 3D code and the pack's face are warmed 600 ms after it shows)
await sleep(4000);

// The recorder in the page: every request with its start and end, what the screen shows as it changes, and every frame.
await js(`(() => {
  const p = (window.__prof = { fetches: [], seen: [], frames: [], tap: undefined });
  const real = window.fetch;
  window.fetch = async (...args) => {
    const entry = { url: String(args[0]?.url ?? args[0]), method: (args[1]?.method ?? args[0]?.method ?? "GET"), start: performance.now() };
    try { entry.body = typeof args[1]?.body === "string" ? args[1].body.slice(0, 200) : undefined; } catch {}
    p.fetches.push(entry);
    try {
      const res = await real(...args);
      entry.status = res.status;
      entry.end = performance.now();
      return res;
    } catch (e) {
      entry.end = performance.now();
      entry.error = String(e);
      throw e;
    }
  };
  let last = performance.now();
  let state = "";
  const frame = (now) => {
    const overlay = document.querySelector(".rip3d");
    const slab = document.querySelector(".card-page-slab .slab");
    const hint = document.querySelector(".rip3d-hint");
    const now_state = JSON.stringify({
      overlay: !!overlay,
      mode: overlay?.dataset.mode,
      phase: overlay?.dataset.phase,
      status: document.querySelector(".rip3d-line")?.textContent,
      hint: !!hint && getComputedStyle(hint).opacity === "1",
      path: location.pathname.startsWith("/cards/") ? "card" : "pack",
      slab: !!slab && slab.complete && slab.naturalWidth > 0,
    });
    if (now_state !== state) {
      state = now_state;
      p.seen.push({ at: now, ...JSON.parse(now_state) });
    }
    if (p.tap !== undefined) p.frames.push({ at: now, ms: now - last, overlay: !!overlay });
    last = now;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
})()`);

await tap(RIP);
await js(`window.__prof.tap = performance.now()`);

// Tear as soon as the pack asks to be torn, as a Player who is not waiting would.
if (TEAR) {
  if (await waitFor(`window.__prof.seen.some((s) => s.hint)`, 60_000, 50)) {
    await sleep(Number(process.env.TEAR_AFTER_MS ?? 300));
    const { w, h } = await js(`({ w: innerWidth, h: innerHeight })`);
    if (HOW === "skip") await tap(`document.querySelector(".rip3d-skip")`);
    else if (HOW === "swipe") {
      // along the dotted line, from its left end to its right end (window.__rip3d is there in a dev build)
      const line = await js(`window.__rip3d?.scene?.tearLineOnScreen() ?? { left: 0.2, right: 0.8, y: 0.4 }`);
      const y = line.y * h + 12;
      const touch = (type, x) =>
        tab.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
      await touch("touchStart", line.left * w + 8);
      for (let i = 1; i <= 20; i++) {
        await touch("touchMove", line.left * w + 8 + ((line.right - line.left) * w - 16) * (i / 20));
        await sleep(20);
      }
      await touch("touchEnd");
    } else await tab.tapAt(w / 2, h * 0.45);
  }
}
const landed = await waitFor(`window.__prof.seen.some((s) => s.overlay) && !document.querySelector(".rip3d") && location.pathname.startsWith("/cards/")`, 180_000, 100);
if (!landed) {
  console.error(await js(`JSON.stringify(window.__prof.seen.slice(-5))`));
  await fail(`the rip did not land on a Card: ${await js(`document.body.innerText.slice(0, 300)`)}`);
}
await sleep(1500);
if (process.env.SHOT) await shot(process.env.SHOT);

const prof = JSON.parse(await js(`JSON.stringify({ ...window.__prof, marks: window.__ripTiming ?? null, scene: window.__ripScene ?? null, card: location.pathname.split("/").pop(), name: document.querySelector(".card-title")?.textContent, ua: navigator.userAgent, w: innerWidth, h: innerHeight })`));
await tab.close();

const t0 = prof.tap;
const rel = (t) => (t === undefined ? undefined : Math.round(t - t0));
const ends = (re, method) => prof.fetches.filter((f) => re.test(f.url) && (!method || f.method === method) && f.end !== undefined);
const firstSeen = (test) => prof.seen.find(test)?.at;
const lastOf = (list) => list[list.length - 1];

// The waits, from the page's own requests and screen.
const generate = lastOf(ends(/\/generatePack/));
const submit = lastOf(ends(/\/submitTransaction/));
const opens = ends(/\/openPack/);
const prices = ends(/buyback\/available\?nft=/);
const firstOpen = opens[0];
const lastOpen = lastOf(opens);
const lastPrice = lastOf(prices);
const cardShown = firstSeen((s) => s.path === "card");
const slabDrawn = firstSeen((s) => s.slab);
const overlayShown = firstSeen((s) => s.overlay);
const hintShown = firstSeen((s) => s.hint);
const torn = firstSeen((s) => s.phase === "torn");
const burst = firstSeen((s) => s.phase === "burst");
const done = firstSeen((s) => s.phase === "done");
const gone = prof.seen.find((s) => !s.overlay && s.at > (overlayShown ?? 0))?.at;
const texture = lastOf(ends(/\/api\/card-image/));
const facts = ends(/\/api\/cards\/[^/]+\/data/)[0];

const points = {
  "Rip pressed": 0,
  "opening screen shown": rel(overlayShown),
  "pack can be torn (3D scene up)": rel(hintShown),
  "pack torn": rel(torn),
  "purchase built (generatePack)": rel(generate?.end),
  "purchase sent (submitTransaction)": rel(submit?.end),
  "payment confirmed (first openPack asked)": rel(firstOpen?.start),
  "pack opened: Card known (last openPack)": rel(lastOpen?.end),
  "Buyback Price known": rel(lastPrice?.end),
  "Card's screen on the address": rel(cardShown),
  "slab image drawn on the Card's screen": rel(slabDrawn),
  "Card facts answered": rel(facts?.end),
  "texture fetched (last card-image)": rel(texture?.end),
  "pack bursts": rel(burst),
  "slab at rest (hand-over starts)": rel(done),
  "opening screen gone": rel(gone),
};
const between = (a, b) => (points[a] === undefined || points[b] === undefined ? undefined : points[b] - points[a]);
const stages = {
  "purchase built": between("Rip pressed", "purchase built (generatePack)"),
  "signed and sent": between("purchase built (generatePack)", "purchase sent (submitTransaction)"),
  "transaction confirmation": between("purchase sent (submitTransaction)", "payment confirmed (first openPack asked)"),
  "pack opened (Card data)": between("payment confirmed (first openPack asked)", "pack opened: Card known (last openPack)"),
  "Buyback Price": between("pack opened: Card known (last openPack)", "Buyback Price known"),
  "Card's screen reads and draws its slab": between("Buyback Price known", "slab image drawn on the Card's screen"),
  "slab drawn to burst (facts, texture)": between("slab image drawn on the Card's screen", "pack bursts"),
  "burst to slab at rest (animation)": between("pack bursts", "slab at rest (hand-over starts)"),
  "hand-over fade": between("slab at rest (hand-over starts)", "opening screen gone"),
  "Rip pressed to opening screen gone": points["opening screen gone"],
};

// Frames while the opening screen is up.
const frames = prof.frames.filter((f) => f.overlay).map((f) => f.ms);
const sorted = [...frames].sort((a, b) => a - b);
const q = (p) => (sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] * 10) / 10 : undefined);
const gaps = prof.frames
  .filter((f) => f.overlay && f.ms > 50)
  .map((f) => ({ atMs: rel(f.at), gapMs: Math.round(f.ms) }));
const report = {
  sampledAt: new Date().toISOString(),
  base: BASE,
  pack: PACK,
  card: prof.card,
  name: prof.name,
  browser: prof.ua,
  viewport: `${prof.w}x${prof.h}`,
  pointsMsAfterRip: points,
  stagesMs: stages,
  appMarksMsAfterRip: prof.marks ? Object.fromEntries(Object.entries(prof.marks).map(([k, v]) => [k, rel(v)])) : null,
  sceneStartMs: prof.scene,
  polls: { openPack: opens.length, buybackAvailable: prices.length },
  frames: { count: frames.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: q(1), over50: gaps.length, gaps },
  requests: prof.fetches.map((f) => ({ url: f.url.replace(/\?.*/, ""), method: f.method, startMs: rel(f.start), ms: f.end === undefined ? undefined : Math.round(f.end - f.start), status: f.status, body: /solana/.test(f.url) ? /"method":"(\w+)"/.exec(f.body ?? "")?.[1] : undefined })),
};
if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ card: report.name, stagesMs: stages, frames: { ...report.frames, gaps: report.frames.gaps.slice(0, 12) }, polls: report.polls, appMarksMsAfterRip: report.appMarksMsAfterRip, sceneStartMs: report.sceneStartMs }, null, 2));
