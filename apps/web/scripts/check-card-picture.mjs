// Does a Card keep its picture through a borrow, without a reload? Checked in a real browser: a phone's over adb, or any
// Chromium that answers the DevTools protocol over HTTP. Each run buys one pack with the browser's demo wallet (devnet),
// borrows against the Card that comes out, repays, and looks for the Card's picture on the wait screen, on the Card's
// screen while the Loan is open, on the receipt and in Your Cards. Nothing is reloaded between the rip and Your Cards. It
// also records every request for the Card's picture and its metadata, with the answer, so a missing picture has its cause
// beside it (ticket 54: Arweave answered 429 to the metadata read after the borrow).
//
//   adb forward tcp:9444 localabstract:chrome_devtools_remote
//   CDP_URL=http://localhost:9444 BASE_URL=https://<tailnet host>:<port> PACK=eipokemon_250 RUNS=5 OUT=<folder> ADB_SHOTS=1 \
//     node scripts/check-card-picture.mjs
//
// The demo wallet is made on first use and topped up with "Get 100 devnet USDC" until it can pay for the pack. With
// ADB_SHOTS=1 the screenshots are the phone's own screen, and the phone is kept awake while the check runs. Exits 1 when a
// picture is missing at any step, 2 when a run could not be driven to its end.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openTab, sleep } from "./cdp.mjs";

const CDP = process.env.CDP_URL ?? "http://localhost:9222";
const BASE = process.env.BASE_URL ?? "http://localhost:3111";
const PACK = process.env.PACK ?? "eipokemon_250";
const RUNS = Number(process.env.RUNS ?? 1);
const OUT = process.env.OUT ?? ".";
const LABEL = process.env.LABEL ?? PACK;
const ADB_SHOTS = process.env.ADB_SHOTS === "1";
mkdirSync(OUT, { recursive: true });
// A phone that falls asleep stops drawing the page; the taps this script sends do not count as someone using it.
const awake = ADB_SHOTS
  ? setInterval(() => execFileSync("adb", ["shell", "input", "keyevent", "KEYCODE_WAKEUP"]), 15_000)
  : undefined;

// In the page: every request for a picture or a Card's metadata with its answer, and every picture that loads or fails.
const RECORDER = `(() => {
  if (window.__pic) return;
  const t0 = performance.now();
  const p = (window.__pic = { fetches: [], images: [] });
  const now = () => Math.round(performance.now() - t0);
  const real = window.fetch;
  window.fetch = async (...args) => {
    const url = String(args[0]?.url ?? args[0]);
    const entry = { url, start: now() };
    if (/arweave|cloudfront|collectorcrypt\\.com\\/(?!api)|card-image/.test(url)) p.fetches.push(entry);
    try {
      const res = await real(...args);
      entry.status = res.status;
      entry.retryAfter = res.headers.get("retry-after") ?? undefined;
      entry.end = now();
      return res;
    } catch (e) {
      entry.end = now();
      entry.error = String(e);
      throw e;
    }
  };
  for (const type of ["load", "error"]) {
    document.addEventListener(type, (ev) => {
      const el = ev.target;
      if (el instanceof HTMLImageElement && el.classList.contains("slab")) {
        p.images.push({ at: now(), type, src: el.currentSrc || el.src, width: el.naturalWidth, screen: location.pathname });
      }
    }, true);
  }
})()`;

/** The Card's picture inside `scope`: the address drawn, or why there is none. */
const picture = (scope) => `(() => {
  const root = ${scope};
  if (!root) return { present: false, why: "the place for the picture is not on screen" };
  const drawn = [...root.querySelectorAll("img.slab")].filter(
    (i) => i.complete && i.naturalWidth > 0 && getComputedStyle(i).opacity !== "0" && i.getBoundingClientRect().width > 0,
  );
  if (drawn.length > 0) return { present: true, src: drawn[0].currentSrc || drawn[0].src };
  const asked = [...root.querySelectorAll("img.slab")].map((i) => i.currentSrc || i.src);
  return { present: false, why: asked.length ? "asked for, not drawn: " + asked.join(", ") : "no address to ask for", empty: root.querySelectorAll(".slab-empty").length };
})()`;

const tab = await openTab(CDP, `${BASE}/packs/${PACK}`);
const { js, waitFor, tap, button, send } = tab;
await send("Page.addScriptToEvaluateOnNewDocument", { source: RECORDER });

const shot = async (name) => {
  const file = join(OUT, `${name}.png`);
  if (ADB_SHOTS) writeFileSync(file, execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 64 << 20 }));
  else await tab.shot(file);
  return file;
};
const BALANCE = `Number(/Balance \\$([\\d,.]+)/.exec(document.body.innerText)?.[1]?.replace(/,/g, "") ?? NaN)`;
const RIP = `[...document.querySelectorAll(".btn.primary.rip")].find((b) => b.getBoundingClientRect().width > 0)`;
class Stuck extends Error {}
const must = async (what, expression, ms = 60_000) => {
  if (!(await waitFor(expression, ms))) {
    throw new Stuck(`${what} (screen: ${String(await js(`document.body.innerText.slice(0, 200)`)).replace(/\s+/g, " ")})`);
  }
};

async function oneRun(n) {
  const id = `${LABEL}-${String(n).padStart(2, "0")}`;
  const steps = {};
  const look = async (step, scope, settleMs = 0) => {
    // the picture has this long to come from the browser's cache before the step is judged
    await waitFor(`${picture(scope)}.present`, settleMs, 100);
    steps[step] = { ...(await js(picture(scope))), shot: await shot(`${id}-${step}`) };
    console.log(`${id} ${step}: ${steps[step].present ? `picture ${steps[step].src}` : `NO PICTURE (${steps[step].why})`}`);
  };

  await send("Page.navigate", { url: `${BASE}/packs/${PACK}` });
  await must("the pack's page", `!!${RIP}`, 90_000);
  await js(RECORDER);
  await js(`localStorage.setItem("card-margin:guide-seen", "1")`);
  // the header says which it is once the page has read the browser's wallet
  await must("a wallet or Connect wallet", `/Balance \\$/.test(document.body.innerText) || !!${button("Connect wallet")}`, 30_000);
  await sleep(500);
  if (!(await js(`/Balance \\$/.test(document.body.innerText)`))) {
    // each tap waits for its target to stop moving: a tap sent while the dialog opens lands on nothing
    await sleep(1500);
    await tap(button("Connect wallet"));
    await must("the demo wallet's button", `!!${button("Try with a demo wallet")}`, 15_000);
    await sleep(1200);
    await tap(button("Try with a demo wallet"));
  }
  await must("a balance", `/Balance \\$/.test(document.body.innerText)`, 90_000);
  const price = Number(await js(`Number(/\\$([\\d,.]+)/.exec(${RIP}?.textContent ?? "")?.[1] ?? NaN)`));
  for (let press = 0; press < 6 && (await js(`/Need \\$/.test(${RIP}?.textContent ?? "")`)); press++) {
    const before = await js(BALANCE);
    await tap(button("Get 100 devnet USDC"));
    await must("the devnet USDC to arrive", `${BALANCE} > ${before}`, 60_000);
  }
  await must("Rip to be ready", `(() => { const b = ${RIP}; return b && !b.disabled && /Rip/.test(b.textContent); })()`, 30_000);
  await sleep(1500);
  await tap(RIP);
  await must("the opening screen", `!!document.querySelector(".rip3d")`, 30_000);
  // Skip tears the pack as soon as the Card is known; without it, a tap on the pack does.
  for (let i = 0; i < 90 && (await js(`!!document.querySelector(".rip3d")`)); i++) {
    if (await js(`!!document.querySelector(".rip3d-skip")`)) await tap(`document.querySelector(".rip3d-skip")`).catch(() => undefined);
    await sleep(1500);
  }
  await must("the Card's screen after the rip", `location.pathname.startsWith("/cards/") && !document.querySelector(".rip3d") && !!${button("Sell for")}`, 120_000);
  const card = await js(`location.pathname.split("/").pop()`);
  await look("1-card-after-rip", `document.querySelector(".card-page") ?? document.querySelector("main")`, 5000);
  const yourCards = async () => {
    await js(`document.querySelector('a[href="/cards"]').click()`);
    const row = `document.querySelector('a.yours-row[href="/cards/${card}"]')`;
    await must("the Card in Your Cards", `location.pathname === "/cards" && !!${row}`, 90_000);
    await js(`${row}.scrollIntoView({ block: "center", behavior: "instant" })`);
    await look("5-your-cards", row, 4000);
    const seen = JSON.parse(await js(`JSON.stringify(window.__pic ?? {})`));
    // the address this browser now keeps for the Card: the one every later screen asks for first
    const kept = await js(`localStorage.getItem("card-margin:picture:${card}")`);
    return { kept, requests: seen.fetches, images: seen.images };
  };
  // A Card that cannot be borrowed against has no borrow to check: its picture is looked for on its screen and in Your Cards.
  if (!(await waitFor(`!!${button("Borrow and trade")}`, 8000))) {
    console.log(`${id}: this Card cannot be borrowed against`);
    return { id, card, price, borrowed: false, steps, ...(await yourCards()) };
  }

  await tap(button("Borrow and trade"));
  await must("the trade ticket", `(() => { const b = ${button("Long")}; return !!b; })()`, 60_000);
  await sleep(800);
  await tap(button("Long"));
  await must("the wait screen", `!!document.querySelector(".card-wait")`, 30_000);
  await sleep(1200);
  await look("2-wait-screen", `document.querySelector(".card-wait")`, 2000);
  // The picture has to be there for the whole wait, not only when it starts.
  let waitHeld = true;
  while (await js(`!!document.querySelector(".card-wait")`)) {
    if (await js(`document.querySelector(".card-wait")?.classList.contains("failed") ?? false`)) {
      throw new Stuck(`the borrow failed: ${await js(`document.querySelector(".card-wait")?.innerText.slice(0, 200)`)}`);
    }
    const now = await js(`(() => { const w = document.querySelector(".card-wait"); return !w || ${picture("w")}.present; })()`);
    waitHeld &&= now;
    if (await js(`!!${button("See your Card")}`)) {
      await tap(button("See your Card"));
      break;
    }
    await sleep(250);
  }
  steps["2-wait-screen"].heldThroughout = waitHeld;
  if (!waitHeld) steps["2-wait-screen"].present = false;

  await must("the Card on loan", `!!${button("Repay")}`, 90_000);
  // Judged at once and again after the screen has had time to read the Card: the picture must be there both times.
  await look("3-loan-at-once", `document.querySelector(".card-page")`, 1500);
  await sleep(8000);
  await look("3-loan-settled", `document.querySelector(".card-page")`, 0);

  await tap(button("Repay"));
  await must("the receipt", `[...document.querySelectorAll("h1")].some((h) => /Card returned/.test(h.textContent))`, 120_000);
  await look("4-receipt", `document.querySelector("main")`, 1500);

  return { id, card, price, borrowed: true, steps, ...(await yourCards()) };
}

const runs = [];
let stuck;
for (let n = 1; n <= RUNS; n++) {
  try {
    runs.push(await oneRun(n));
  } catch (e) {
    if (!(e instanceof Stuck)) throw e;
    stuck = `run ${n}: could not reach ${e.message}`;
    console.error(stuck);
    await shot(`${LABEL}-${String(n).padStart(2, "0")}-stuck`).catch(() => undefined);
    break;
  }
}
clearInterval(awake);
const browser = await js(`navigator.userAgent`).catch(() => "unknown");
await tab.close();

const missing = runs.flatMap((r) => Object.entries(r.steps).filter(([, s]) => !s.present).map(([step]) => `${r.id} ${step}`));
const report = { sampledAt: new Date().toISOString(), base: BASE, pack: PACK, browser, runsAsked: RUNS, runsDone: runs.length, stuck, missing, runs };
writeFileSync(join(OUT, `${LABEL}-report.json`), JSON.stringify(report, null, 2));
const checks = runs.reduce((n, r) => n + Object.keys(r.steps).length, 0);
const arweave = runs.flatMap((r) => r.requests.filter((q) => /arweave/.test(q.url))).length;
const notKept = runs.filter((r) => !r.kept).map((r) => r.id);
console.log(`requests to Arweave: ${arweave}; Cards with no kept picture address: ${notKept.length ? notKept.join(", ") : "none"}`);
const borrows = runs.filter((r) => r.borrowed).length;
console.log(`${runs.length} of ${RUNS} packs ripped on ${PACK}, ${borrows} borrowed against; pictures missing at ${missing.length} of ${checks} checks${missing.length ? `: ${missing.join(", ")}` : ""}`);
console.log(missing.length || stuck ? "FAIL" : "PASS");
process.exit(missing.length ? 1 : stuck ? 2 : 0);
