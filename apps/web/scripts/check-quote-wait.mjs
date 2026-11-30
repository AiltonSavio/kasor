// Ticket 60 in a real browser: borrow against a Card, repay, and borrow against it again while Collector Crypt's Quote from
// the first borrow is in its last minute. Collector Crypt hands that same Quote back until it expires, and the Attestor
// refuses one with under 60 s left, so the second borrow must wait ("Getting a fresh price", counting down) and then borrow,
// with no refusal and no Card left in its Custody. Each loan is repaid, so the Card ends in the wallet.
//
//   PHONE=1 BASE_URL=http://localhost:3111 CARD=<address> OUT=<folder> node scripts/check-quote-wait.mjs
//
// PHONE=1 reaches the phone's browser on a free local port it forwards and removes at the end, and takes the phone's own
// screenshots. Without it, CDP_URL names a Chromium already listening. The browser's own demo wallet holds the Card. LEFT is
// how many seconds of the first Quote are left when the second borrow starts (default 50). Exits 0 when the second borrow
// waited and then borrowed, 1 when it was refused or did not wait, 2 when a step could not be driven.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openTab, sleep } from "./cdp.mjs";

const PHONE = process.env.PHONE === "1";
const BASE = process.env.BASE_URL ?? "http://localhost:3111";
const CARD = process.env.CARD;
const OUT = process.env.OUT ?? ".";
const LEFT = Number(process.env.LEFT ?? 50);
if (!CARD) throw new Error("CARD=<address> names the Card to borrow against");
mkdirSync(OUT, { recursive: true });
const adb = (...args) => execFileSync("adb", args, { maxBuffer: 64 << 20 });
let CDP = process.env.CDP_URL ?? "http://localhost:9222";
if (PHONE) {
  // `tcp:0` lets adb choose a port nobody is listening on, and prints it
  const port = adb("forward", "tcp:0", "localabstract:chrome_devtools_remote").toString().trim();
  CDP = `http://localhost:${port}`;
  process.on("exit", () => {
    try {
      adb("forward", "--remove", `tcp:${port}`);
    } catch {
      // already gone
    }
  });
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(130));
}
// a phone that falls asleep stops drawing the page
const awake = PHONE ? setInterval(() => adb("shell", "input", "keyevent", "KEYCODE_WAKEUP"), 15_000) : undefined;

const tab = await openTab(CDP, `${BASE}/cards/${CARD}`);
const { js, waitFor, tap, button } = tab;
const t0 = Date.now();
const at = () => `${((Date.now() - t0) / 1000).toFixed(1)} s`;
const events = [];
const note = (what, extra = {}) => {
  const e = { at: new Date().toISOString(), what, ...extra };
  events.push(e);
  console.log(`${at()} ${what}${Object.keys(extra).length ? ` ${JSON.stringify(extra)}` : ""}`);
};
const shot = async (name) => {
  const file = join(OUT, `${name}.png`);
  if (PHONE) writeFileSync(file, adb("exec-out", "screencap", "-p"));
  else await tab.shot(file);
  return file;
};
class Stuck extends Error {}
const must = async (what, expression, ms = 60_000) => {
  if (!(await waitFor(expression, ms))) {
    throw new Stuck(`${what} (screen: ${String(await js(`document.body.innerText.slice(0, 240)`)).replace(/\s+/g, " ")})`);
  }
};
const KEPT = `Number(localStorage.getItem("card-margin:custody-quote:${CARD}") ?? NaN)`;
const WAIT_TEXT = `document.querySelector(".card-wait")?.innerText.replace(/\\s+/g, " ") ?? ""`;
const ON_LOAN = `!!${button("Repay")}`;
const HELD = `!!${button("Borrow and trade")}`;
const DEPOSITED = `!!${button("Continue")} && /Card deposited/.test(document.body.innerText)`;

const openCard = async () => {
  await tab.send("Page.navigate", { url: `${BASE}/cards/${CARD}` });
  await must("the Card's screen", `${ON_LOAN} || ${HELD} || ${DEPOSITED}`, 90_000);
  await sleep(1500);
};

/** Watches the wait until it closes: every line it showed, when the countdown started and ended, and whether it failed. */
async function borrow(label) {
  const start = await js(`${HELD}`) ? "Borrow and trade" : "Continue";
  note(`${label}: press ${start}`, { kept: await js(KEPT), now: Math.floor(Date.now() / 1000) });
  await tap(button(start));
  await must("the trade ticket", `!!document.querySelector(".btn.up:not([disabled])")`, 60_000);
  await sleep(1000);
  await tap(`document.querySelector(".btn.up")`);
  await must("the wait screen", `!!document.querySelector(".card-wait")`, 30_000);
  const seen = [];
  let countdown;
  let failed;
  let shotCountdown = false;
  while (await js(`!!document.querySelector(".card-wait")`)) {
    const text = await js(WAIT_TEXT);
    if (seen.at(-1) !== text) seen.push(text);
    const m = /Ready in (\d+) s/.exec(text);
    if (m) {
      countdown ??= { first: Number(m[1]), startedAt: new Date().toISOString() };
      countdown.last = Number(m[1]);
      countdown.endedAt = new Date().toISOString();
      if (!shotCountdown) {
        shotCountdown = true;
        await shot(`${label}-1-getting-a-fresh-price`);
      }
    }
    if (await js(`document.querySelector(".card-wait")?.classList.contains("failed") ?? false`)) {
      failed = text;
      await shot(`${label}-refused`);
      break;
    }
    if (await js(`document.querySelector(".card-wait")?.classList.contains("done") ?? false`)) {
      await shot(`${label}-2-trade-open`);
      await tap(button("See your Card"));
      break;
    }
    await sleep(250);
  }
  // only the lines that changed in words, not each second of the countdown
  const lines = seen.filter((t, i) => i === 0 || t.replace(/\d+ s/, "") !== seen[i - 1].replace(/\d+ s/, ""));
  note(`${label}: wait ended`, { failed: failed ?? null, countdown: countdown ?? null, lines });
  return { failed, countdown, lines };
}

async function repay(label) {
  await must("the Card on loan", ON_LOAN, 120_000);
  await sleep(2000);
  await shot(`${label}-3-on-loan`);
  await tap(button("Repay"));
  await must("the receipt", `[...document.querySelectorAll("h1")].some((h) => /Card returned/.test(h.textContent))`, 120_000);
  await shot(`${label}-4-card-returned`);
  note(`${label}: repaid, Card returned`);
}

let result = 2;
let stuck;
let first;
let second;
try {
  await openCard();
  if (await js(ON_LOAN)) await repay("0-earlier-loan").then(openCard);
  await shot("0-card-screen");
  first = await borrow("1-first-borrow");
  if (first.failed) throw new Stuck(`the first borrow was refused: ${first.failed}`);
  await repay("1-first-borrow");
  const kept = await js(KEPT);
  if (!Number.isFinite(kept)) throw new Stuck("the browser kept no Quote expiry after the first borrow");
  const startAt = (kept - LEFT) * 1000;
  note("the first borrow's Quote", { expiresAt: kept, secondBorrowAt: new Date(startAt).toISOString() });
  await openCard();
  while (Date.now() < startAt) await sleep(Math.min(5_000, startAt - Date.now()));
  await shot("2-before-second-borrow");
  second = await borrow("2-second-borrow");
  const refusedQuote = /price offer|Quote/.test(second.failed ?? "");
  if (second.failed) note("the second borrow was refused", { refusedQuote });
  else await repay("2-second-borrow");
  const waited = second.countdown !== undefined && second.countdown.first >= LEFT - 5;
  result = !second.failed && waited ? 0 : 1;
} catch (e) {
  if (!(e instanceof Stuck)) throw e;
  stuck = e.message;
  console.error(`could not reach ${stuck}`);
  await shot("stuck").catch(() => undefined);
}
clearInterval(awake);
const holder = await js(`document.body.innerText.slice(0, 300)`).catch(() => "");
await tab.close();
writeFileSync(
  join(OUT, "report.json"),
  JSON.stringify({ base: BASE, card: CARD, left: LEFT, stuck, first, second, events, lastScreen: holder }, null, 2),
);
console.log(result === 0 ? "PASS: the second borrow waited for a fresh price, then borrowed" : stuck ? "STUCK" : "FAIL");
process.exit(result);
