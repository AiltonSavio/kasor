// BASE_URL=<url> RECORD=<file.mp4> node scripts/record-returning-cards.mjs
// A returning Player opens Your Cards (ticket 170): a throwaway demo wallet rips a $25 devnet pack and opens Your Cards
// once, the tab is closed, and a new tab opens Your Cards again, recorded at 390 x 844. Prints when the Cards were drawn
// from the copy saved on the last visit and when this visit's read replaced it; fails past 300 ms and 3 s.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openTab, sleep, STORIES_SEEN, startChromium } from "./cdp.mjs";

const origin = new URL(process.env.BASE_URL).origin;
const RECORD = process.env.RECORD;
const PHONE = { width: 390, height: 844, deviceScaleFactor: 2, mobile: true };

/** Writes the screencast's frames as a video that keeps each frame for the time it was on screen. */
function writeVideo(shots, file) {
  const dir = `${file}.frames`;
  mkdirSync(dir, { recursive: true });
  const list = shots.flatMap((shot, i) => {
    const name = join(dir, `${String(i).padStart(5, "0")}.jpg`);
    writeFileSync(name, Buffer.from(shot.data, "base64"));
    const seconds = Math.max(0.01, (shots[i + 1]?.at ?? shot.at + 0.5) - shot.at);
    return [`file '${name}'`, `duration ${seconds.toFixed(3)}`];
  });
  writeFileSync(join(dir, "list.txt"), list.join("\n"));
  execFileSync(
    "ffmpeg",
    ["-y", "-f", "concat", "-safe", "0", "-i", join(dir, "list.txt"), "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2"]
      .concat(["-fps_mode", "vfr", "-pix_fmt", "yuv420p", file]),
    { stdio: "ignore" },
  );
  rmSync(dir, { recursive: true });
}

async function phoneTab(browser) {
  const tab = await openTab(browser.cdpUrl, "about:blank");
  await tab.send("Emulation.setDeviceMetricsOverride", PHONE);
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });
  return tab;
}

async function press(tab, label) {
  const control = tab.button(label);
  assert(await tab.waitFor(`Boolean(${control})`, 60000), `Missing ${label}`);
  await tab.js(`(${control}).click()`);
}

const browser = await startChromium({ name: "record-returning-cards" });
try {
  const first = await phoneTab(browser);
  await first.send("Page.navigate", { url: `${origin}/?c=onepiece` });
  await press(first, "Connect wallet");
  await press(first, "Try with a demo wallet");
  assert(
    await first.waitFor(
      "!!document.querySelector('.account-menu') && performance.getEntriesByType('resource').some(r=>new URL(r.name).pathname==='/api/drip' && r.responseStatus===200)",
      60000,
    ),
    "The starter drip did not fund the wallet",
  );
  await press(first, "Rip · $25");
  assert(await first.waitFor("location.pathname.startsWith('/cards/')", 90000), "The pack purchase failed");
  const card = await first.js("location.pathname");
  await first.send("Page.navigate", { url: `${origin}/cards` });
  const row = `document.querySelector('a.yours-row[href="${card}"]')`;
  assert(await first.waitFor(`!!${row} && !document.querySelector('[data-last-visit]')`, 60000), "Your Cards never listed the Card");
  // The visit is saved a moment after its reads land, and again as the page is left.
  await sleep(3000);
  await first.close();

  const next = await phoneTab(browser);
  const shots = [];
  if (RECORD) {
    next.on((m) => {
      if (m.method !== "Page.screencastFrame") return;
      shots.push({ at: m.params.metadata.timestamp, data: m.params.data });
      void next.send("Page.screencastFrameAck", { sessionId: m.params.sessionId });
    });
    await next.send("Page.startScreencast", { format: "jpeg", quality: 70 });
  }
  await next.send("Page.navigate", { url: `${origin}/cards` });
  assert(await next.waitFor("location.pathname === '/cards'", 30000, 10), "Did not reach Your Cards");
  const times = await next.js(`new Promise(resolve => {
    const end = performance.now() + 30000;
    let saved;
    function frame() {
      const shown = ${row}?.getBoundingClientRect().height > 0;
      const fromLastVisit = !!document.querySelector('[data-last-visit]');
      if (shown && fromLastVisit && saved === undefined) saved = Math.round(performance.now());
      if (shown && !fromLastVisit) return resolve({ savedMs: saved ?? null, freshMs: Math.round(performance.now()) });
      if (performance.now() > end) return resolve({ savedMs: saved ?? null, freshMs: null });
      requestAnimationFrame(frame);
    }
    frame();
  })`);
  await sleep(1500);
  if (RECORD) {
    await next.send("Page.stopScreencast");
    writeVideo(shots, RECORD);
  }
  console.log(JSON.stringify({ card, ...times, video: RECORD }));
  assert(times.savedMs !== null && times.savedMs <= 300, `Saved copy drawn at ${times.savedMs} ms, not within 300`);
  assert(times.freshMs !== null && times.freshMs <= 3000, `Fresh list at ${times.freshMs} ms, not within 3 s`);
} finally {
  browser.stop();
}
