// @ts-check
// BASE_URL=<url> [MINT=<token, USDC by default>] RECORD=<file.mp4> node scripts/record-returning-cards.mjs
// A returning Player opens Your Cards: a throwaway demo wallet rips a $25 devnet pack on a token's page and opens Your Cards
// once, the tab is closed, and a new tab opens Your Cards again, recorded at 390 x 844. Prints when the Cards were drawn
// from the copy saved on the last visit and when this visit's read replaced it; fails past 300 ms and 3 s.
import assert from "node:assert/strict";
import {
  connectDemoWallet,
  phoneTab,
  press,
  requireBaseUrl,
  sleep,
  startChromium,
  startVideo,
} from "./cdp.mjs";
import { readPackTargets } from "./token-pack-targets.mjs";

const origin = new URL(requireBaseUrl(process.env.BASE_URL)).origin;
const RECORD = process.env.RECORD;
const { purchase } = await readPackTargets(origin);
assert(purchase, "Need a $25 Pack on sale for the token");
const browser = await startChromium({ name: "record-returning-cards" });
try {
  const first = await phoneTab(browser, { deviceScaleFactor: 2 });
  await first.send("Page.navigate", { url: origin + purchase });
  await connectDemoWallet(first);
  await press(first, "Rip · $25");
  assert(await first.waitFor("location.pathname.startsWith('/cards/')", 90000), "The pack purchase failed");
  const card = await first.js("location.pathname");
  await first.send("Page.navigate", { url: `${origin}/cards` });
  const row = `document.querySelector('a[data-yours-card][href="${card}"]')`;
  assert(
    await first.waitFor(`!!${row} && !document.querySelector('[data-last-visit]')`, 60000),
    "Your Cards never listed the Card",
  );
  // The visit is saved a moment after its reads land, and again as the page is left.
  await sleep(3000);
  await first.close();

  const next = await phoneTab(browser, { deviceScaleFactor: 2 });
  const finishVideo = RECORD ? await startVideo(next, RECORD) : undefined;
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
  if (finishVideo) await finishVideo();
  console.log(JSON.stringify({ card, ...times, video: RECORD }));
  assert(
    times.savedMs !== null && times.savedMs <= 300,
    `Saved copy drawn at ${times.savedMs} ms, not within 300`,
  );
  assert(
    times.freshMs !== null && times.freshMs <= 3000,
    `Fresh list at ${times.freshMs} ms, not within 3 s`,
  );
} finally {
  browser.stop();
}
