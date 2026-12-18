// @ts-check
// A token page that opens no Pack, at desktop and phone sizes: an unpriced or unknown token keeps its header with the
// reason and Find another token on the first screen, not in an alert box (words that are no address, without a header); a filter with no Pack offers the nearest
// filters, and each one pressed shows a Pack to rip. ui-baseline compares the phone sizes; this also holds the desktop.
// BASE_URL=http://localhost:<port> [SHOT_DIR=<folder>] node scripts/check-token-unavailable.mjs

import assert from "node:assert/strict";
import { join } from "node:path";
import { mintPath } from "../src/lib/routes.ts";
import { openTab, startChromium } from "./cdp.mjs";

const base = process.env.BASE_URL ?? "http://localhost:3111";
const browser = await startChromium({ name: "token-unavailable" });
let checks = 0;
/** @param {string} what */
const pass = (what) => {
  checks++;
  console.log("PASS", what);
};

try {
  const tab = await openTab(browser.cdpUrl, "about:blank");
  /**
   * @param {string} state
   * @param {string} ready
   */
  const open = async (state, ready) => {
    await tab.send("Page.navigate", { url: `${base}/dev/token-page/${state}` });
    assert(
      await tab.waitFor(`${ready} && document.fonts.status === "loaded"`, 90_000),
      `${state} never drew`,
    );
  };
  /**
   * @param {string} name
   * @param {number} width
   * @param {number} height
   */
  const shot = async (name, width, height) => {
    if (process.env.SHOT_DIR)
      await tab.shot(join(process.env.SHOT_DIR, `token-page-${name}-${width}x${height}.png`));
  };
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
    [360, 640],
  ]) {
    await tab.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      mobile: width < 500,
      deviceScaleFactor: 1,
    });
    for (const [state, name] of [
      ["no-price", "FROG"],
      ["unknown", "Unknown token"],
    ]) {
      const at = `${state} ${width}x${height}`;
      await open(state, '!!document.querySelector(".mint-unavailable")');

      const page = await tab.js(`(() => {
        const find = [...document.querySelectorAll(".mint-unavailable a")].find((a) => a.textContent.trim() === "Find another token");
        // The phone's tab bar stands on the window's bottom; the desktop header's links are not a floor.
        const bars = [...document.querySelectorAll("nav[aria-label=Main]")].map((n) => n.getBoundingClientRect());
        const floor = Math.min(innerHeight, ...bars.filter((r) => r.height && r.top > innerHeight / 2).map((r) => r.top));
        return {
          name: document.querySelector(".tk-token h1")?.textContent ?? "",
          mint: document.querySelector(".mint-address")?.getAttribute("title"),
          reason: document.querySelector(".mint-unavailable p")?.textContent ?? "",
          alert: !!document.querySelector("[role=alert], .tk-unavailable"),
          headerFirst: !!(document.querySelector(".tk-token").compareDocumentPosition(document.querySelector(".mint-unavailable")) & Node.DOCUMENT_POSITION_FOLLOWING),
          href: find?.getAttribute("href"),
          findBottom: find?.getBoundingClientRect().bottom ?? Infinity,
          floor,
          fits: document.documentElement.scrollWidth <= innerWidth,
        };
      })()`);
      assert(page.name.includes(name), `${at}: the header names ${name}, not "${page.name}"`);
      assert.equal(
        page.mint,
        "6fDFCq5NNN34ResinV9wHzWPSTnCpDzv5CfduNmZLd3g",
        `${at}: the header carries the mint`,
      );
      assert(page.headerFirst, `${at}: the reason sits under the header`);
      assert(/CoinGecko/.test(page.reason), `${at}: the reason is said`);
      assert(!page.alert, `${at}: no alert box`);
      assert.equal(page.href, "/", `${at}: Find another token opens the finder`);
      assert(page.findBottom <= page.floor, `${at}: Find another token is on the first screen`);
      assert(page.fits, `${at}: fits the window`);
      await shot(state, width, height);
      pass(at);
    }

    {
      const at = `not-a-mint ${width}x${height}`;
      await tab.send("Page.navigate", { url: base + mintPath("FROG") });
      assert(await tab.waitFor('!!document.querySelector(".mint-unavailable")', 90_000), `${at} never drew`);
      const page = await tab.js(`({
        title: document.querySelector(".mint-unavailable h2").textContent,
        reason: document.querySelector(".mint-unavailable p").textContent,
        header: !!document.querySelector(".tk-token"),
        alert: !!document.querySelector("[role=alert]"),
        href: [...document.querySelectorAll(".mint-unavailable a")].find((a) => a.textContent.trim() === "Find another token")?.getAttribute("href"),
        fits: document.documentElement.scrollWidth <= innerWidth,
      })`);
      assert.equal(page.title, "Token not found", at);
      assert.equal(page.reason, "That is not a Solana token address.", at);
      assert(!page.header && !page.alert, `${at}: no token header and no alert box`);
      assert.equal(page.href, "/", `${at}: Find another token opens the finder`);
      assert(page.fits, `${at}: fits the window`);
      await shot("not-a-mint", width, height);
      pass(at);
    }

    const at = `empty-filter ${width}x${height}`;
    const empty = '!!document.querySelector(".filter-empty h2")';
    await open("empty-filter", empty);
    /** @type {{title:string,choices:{words:string,h:number,w:number}[],all:boolean,fits:boolean}} */
    const page = await tab.js(`(() => ({
      title: document.querySelector(".filter-empty h2").textContent,
      choices: [...document.querySelectorAll(".filter-empty-choice")].map((b) => {
        const r = b.getBoundingClientRect();
        return { words: b.querySelector(".filter-empty-name").textContent + " " + b.querySelector(".filter-empty-price").textContent, h: r.height, w: r.width };
      }),
      all: !!document.querySelector(".filter-empty > .btn"),
      fits: document.documentElement.scrollWidth <= innerWidth,
    }))()`);
    assert.equal(page.title, "No Riftbound Packs at $2,500", at);
    assert.deepEqual(
      page.choices.map((c) => c.words),
      ["Riftbound $1,000", "Pokémon $2,500"],
      `${at}: the nearest filters`,
    );
    assert(
      page.choices.every((c) => c.h >= 44 && c.w >= 44),
      `${at}: each choice is a full target`,
    );
    assert(page.all, `${at}: See all Packs`);
    assert(page.fits, `${at}: fits the window`);
    await shot("empty-filter", width, height);
    for (const [press, rip] of [
      ['[...document.querySelectorAll(".filter-empty-choice")][0]', "Rip · $1,000"],
      ['[...document.querySelectorAll(".filter-empty-choice")][1]', "Rip · $2,500"],
      ['document.querySelector(".filter-empty > .btn")', "Rip · "],
    ]) {
      await open("empty-filter", empty);
      if (width < 500) await tab.tap(press);
      else await tab.js(`${press}.click()`);
      assert(
        await tab.waitFor(
          `!document.querySelector(".filter-empty") && [...document.querySelectorAll("button.rip")].some((b) => b.textContent.includes(${JSON.stringify(rip)}))`,
          10_000,
        ),
        `${at}: pressing a choice shows a Pack with ${rip}`,
      );
    }
    pass(`${at}, and its three choices each show a Pack`);
  }
  console.log(`${checks} of ${checks} token page screens pass`);
} finally {
  browser.stop();
}
