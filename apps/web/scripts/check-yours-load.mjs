// @ts-check
// BASE_URL=<server> [PAGE=/dev/screens/yours-load] [DEMO_KEY_FILE=<throwaway key>] [SHOT_DIR=<folder>] node scripts/check-yours-load.mjs
// Your Cards loads with nothing out of place. At 390x844 and 1440x900 the page is opened once (a first visit saves the
// list's sizes), then loaded again and watched frame by frame for WATCH_MS after its first Card is drawn: that Card
// must never move, the browser must record no layout shift from then on, and nothing may be listed and then taken away.
// The fixture (the default PAGE) is the real screen with the chain's "this delivered Card is Ben's now" arriving late.
// On the fixture it also checks the token chips (three tokens: three links of 44 px to their shelves) and that a lone
// token is named once.
// Against a live site: PAGE=/cards with DEMO_KEY_FILE naming a throwaway demo wallet that holds a Card there.
import assert from "node:assert/strict";
import { join } from "node:path";
import {
  demoWalletSeed,
  openTab,
  reporter,
  requireBaseUrl,
  STORIES_SEEN,
  sleep,
  startChromium,
} from "./cdp.mjs";

const origin = new URL(requireBaseUrl(process.env.BASE_URL)).origin;
const PAGE = process.env.PAGE ?? "/dev/screens/yours-load";
const WATCH_MS = Number(process.env.WATCH_MS ?? 4000);
const SHOT_DIR = process.env.SHOT_DIR;
const SIZES = [
  { width: 390, height: 844, deviceScaleFactor: 2, mobile: true },
  { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false },
];

const wallet = process.env.DEMO_KEY_FILE
  ? `localStorage.setItem("kasor:demo-wallet", ${JSON.stringify(demoWalletSeed(process.env.DEMO_KEY_FILE))}); localStorage.setItem("kasor:wallet", "demo");`
  : "";

// Runs before the page's own code: every layout shift, and each frame what stands above the first Card.
const WATCH = `(() => {
  const seen = (window.__load = { shifts: [], frames: [], listed: new Set(), removed: [] });
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      // A line changing inside the footer (the demo wallet's note) is the footer's own; the footer itself moving is not.
      const own = e.sources.filter((s) => { const el = s.node?.nodeType === 1 ? s.node : s.node?.parentElement; return !el?.closest(".site-foot") || el.matches(".site-foot"); });
      if (!e.hadRecentInput && e.value > 0 && own.length > 0)
        seen.shifts.push({ at: Math.round(e.startTime), value: Number(e.value.toFixed(4)), what: own.map((s) => [s.node?.className || s.node?.nodeName || "?", "y", s.previousRect.y, "to", s.currentRect.y].join(" ")).slice(0, 4) });
    }
  }).observe({ type: "layout-shift", buffered: true });
  const top = (el) => { let y = 0; for (let n = el; n; n = n.offsetParent) y += n.offsetTop; return y; };
  let first;
  const frame = () => {
    first ??= document.querySelector("[data-yours-card]")?.getAttribute("href");
    if (first) {
      const card = document.querySelector('[data-yours-card][href="' + first + '"]');
      seen.frames.push({ at: Math.round(performance.now()), top: card ? top(card) : null });
      const now = new Set([...document.querySelectorAll(".cards-screen a[href^='/cards/']")].map((a) => a.getAttribute("href")));
      for (const href of seen.listed) if (!now.has(href)) { seen.removed.push({ at: Math.round(performance.now()), href }); seen.listed.delete(href); }
      for (const href of now) seen.listed.add(href);
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
})();`;

const results = reporter("failure");
const check = results.check;

const browser = await startChromium({ name: "check-yours-load" });
try {
  for (const size of SIZES) {
    const at = `${size.width}x${size.height}`;
    const tab = await openTab(browser.cdpUrl, "about:blank");
    await tab.send("Emulation.setDeviceMetricsOverride", size);
    await tab.send("Page.bringToFront");
    await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN + wallet + WATCH });
    const drawn = "window.__load?.frames.length > 0";
    // A first visit, so the second finds the sizes a returning Player's skeleton is drawn from.
    await tab.send("Page.navigate", { url: origin + PAGE });
    assert(await tab.waitFor(drawn, 60_000, 50), `${at}: no Card was drawn at ${PAGE}`);
    await sleep(WATCH_MS);
    await tab.send("Page.reload");
    await sleep(300);
    assert(await tab.waitFor(drawn, 60_000, 50), `${at}: no Card was drawn after the reload`);
    await sleep(WATCH_MS);
    /** @type {{frames:{at:number,top:number|null}[],shifts:{at:number}[],removed:unknown[]}} */
    const seen = await tab.js(
      "({ shifts: window.__load.shifts, frames: window.__load.frames, removed: window.__load.removed })",
    );
    const first = seen.frames[0];
    const moved = seen.frames.find((f) => f.top !== first.top);
    check(
      !moved,
      `${at}: the first Card stays where it was first drawn (${seen.frames.length} frames, top ${first.top} px)`,
      moved && `drawn at ${first.top} px at ${first.at} ms, at ${moved.top} px at ${moved.at} ms`,
    );
    // Before the first Card there is a skeleton (and, on the fixture, an empty page while it sets itself up); the
    // frame that draws it moves the footer down.
    const after = seen.shifts.filter((s) => s.at > (seen.frames[1]?.at ?? first.at));
    check(
      after.length === 0,
      `${at}: the browser records no layout shift after the frame that draws the first Card (at ${first.at} ms)`,
      JSON.stringify(after),
    );
    check(
      seen.removed.length === 0,
      `${at}: no Card is listed and then taken away`,
      JSON.stringify(seen.removed),
    );
    if (SHOT_DIR) await tab.shot(join(SHOT_DIR, `yours-load-${at}.png`));
    await tab.close();
  }
  if (!process.env.PAGE) {
    // The token chips (several tokens) and the lone token named once, on their fixtures.
    for (const size of SIZES) {
      const at = `${size.width}x${size.height}`;
      const tab = await openTab(browser.cdpUrl, "about:blank");
      await tab.send("Emulation.setDeviceMetricsOverride", size);
      await tab.send("Page.bringToFront");
      await tab.send("Page.navigate", { url: `${origin}/dev/screens/yours-token-twelve` });
      assert(await tab.waitFor("!!document.querySelector('.shelf')", 60_000), `${at}: no shelf was drawn`);
      /** @type {{link:boolean,tab:number,h:number,target:string|null,words:string}[]} */
      const chips = await tab.js(`[...document.querySelectorAll("nav.yours-tokens > *")].map((c) => ({
        link: c.tagName === "A", tab: c.tabIndex, h: c.getBoundingClientRect().height,
        target: document.getElementById(c.getAttribute("href")?.slice(1))?.textContent ?? null,
        words: c.textContent,
      }))`);
      const shelves = await tab.js(
        `[...document.querySelectorAll(".shelf-title")].map((t) => t.textContent)`,
      );
      check(
        chips.length === 3 && chips.every((c, i) => c.link && c.tab === 0 && c.target?.includes(shelves[i])),
        `${at}: three tokens get three chips, each a link a keyboard reaches, to its own shelf`,
        JSON.stringify({ chips, shelves }),
      );
      // The left panel holds them; a phone has one column and leaves them out.
      const panel = size.width >= 900;
      check(
        chips.every((c) => (panel ? c.h >= 44 : c.h === 0)),
        panel ? `${at}: each chip is at least 44 px tall` : `${at}: a phone shows no chips`,
        JSON.stringify(chips.map((c) => c.h)),
      );
      await tab.js(
        `document.documentElement.style.scrollBehavior = "auto"; document.querySelector("nav.yours-tokens > :last-child").click()`,
      );
      await sleep(300);
      const landed = await tab.js(
        `(() => { const r = [...document.querySelectorAll(".shelf-head")].at(-1).getBoundingClientRect(); return { top: r.top, hash: location.hash }; })()`,
      );
      check(
        landed.hash.startsWith("#shelf-") && landed.top >= 0 && landed.top < size.height / 2,
        `${at}: the last chip jumps to its shelf`,
        JSON.stringify(landed),
      );
      await tab.send("Page.navigate", { url: `${origin}/dev/screens/yours-token-one` });
      assert(await tab.waitFor("!!document.querySelector('.shelf')", 60_000), `${at}: no shelf was drawn`);
      const once = await tab.js(
        `({ chips: document.querySelectorAll(".yours-tokens").length, named: document.querySelector("main").innerText.split("Punch").length - 1 })`,
      );
      check(
        once.chips === 0 && once.named === 1,
        `${at}: a lone token is named once, by its shelf`,
        JSON.stringify(once),
      );
      await tab.close();
    }
  }
} finally {
  browser.stop();
}
console.log(results.failed ? `${results.failed} failed` : "all passed");
process.exit(results.failed ? 1 : 0);
