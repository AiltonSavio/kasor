// The creator entry's fixtures at desktop and phone sizes: one name for the heading and the button, the pouch before
// the field on a phone and beside the form on a desktop, the token found before Design page, the proof rule after it,
// Design page above the tab bar, and the wallet's saved pages. ui-baseline compares the phone sizes; this also holds
// the desktop one.
// BASE_URL=http://localhost:<port> [SHOT_DIR=<folder>] node scripts/check-creator-entry.mjs
import assert from "node:assert/strict";
import { join } from "node:path";
import { openTab, startChromium } from "./cdp.mjs";

const base = process.env.BASE_URL ?? "http://localhost:3111";
const states = ["empty", "looking", "found", "found-no-logo", "unknown", "unavailable", "invalid", "wallet", "saved"];
const browser = await startChromium({ name: "creator-entry" });
let checks = 0;
try {
  const tab = await openTab(browser.cdpUrl, "about:blank");
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
    [360, 640],
  ]) {
    await tab.send("Emulation.setDeviceMetricsOverride", { width, height, mobile: width < 500, deviceScaleFactor: 1 });
    for (const state of states) {
      await tab.send("Page.navigate", { url: `${base}/dev/creator-entry/${state}` });
      assert(
        await tab.waitFor(
          '!!document.querySelector(".creator-stage[data-ready] img")?.complete && document.fonts.status === "loaded"',
          60000,
        ),
        `${state} never drew`,
      );
      const page = await tab.js(`(() => {
        const box = (el) => el && el.getBoundingClientRect().toJSON();
        const $ = (s) => document.querySelector(s);
        const field = $(".creator-entry [name=mint]");
        const found = $(".mint-found");
        const design = $(".mint-line > .btn");
        const rule = $(".creator-proof > p");
        const pouch = $(".creator-stage img");
        const tabbar = $(".tabbar");
        const before = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
        return {
          heading: $(".creator-entry h1").textContent,
          button: design.textContent,
          label: $(".mint-line > label").textContent,
          pouchDrawn: pouch.naturalWidth > 0,
          foundFirst: !found || before(found, design),
          ruleAfter: before(design, rule),
          fits: document.documentElement.scrollWidth <= innerWidth,
          floor: tabbar && getComputedStyle(tabbar).display !== "none" ? box(tabbar).top : innerHeight,
          field: box(field),
          found: box(found),
          design: box(design),
          stage: box($(".creator-stage")),
          pouch: box(pouch),
          title: box($(".creator-entry h1")),
          side: box($(".creator-side")),
          pages: [...document.querySelectorAll(".my-pages li button")].map((b) => b.innerText.replace(/\\s+/g, " ").trim()),
          showPages: !!$(".my-pages .btn"),
          noWallet: $(".my-pages p")?.textContent,
          connect: $(".creator-verify .btn")?.textContent,
        };
      })()`);
      const at = `${state} ${width}x${height}`;
      assert.equal(page.heading, "Design your token’s page", at);
      assert.equal(page.button, "Design page", `${at}: the button names what the heading names`);
      assert.equal(page.label, "Token mint or link", at);
      assert(page.pouchDrawn, `${at}: the pouch is drawn`);
      assert(page.foundFirst, `${at}: the token found comes before Design page`);
      assert(page.ruleAfter, `${at}: the proof rule comes after Design page`);
      assert(page.fits, `${at}: fits the window`);
      assert(page.title.left >= 0 && page.title.right <= width, `${at}: the heading is inside the window`);
      assert(
        page.pouch.top >= page.stage.top - 1 && page.pouch.bottom <= page.stage.bottom + 1 && page.pouch.width < page.stage.width,
        `${at}: the pouch stays on its stage`,
      );
      assert.equal(Math.round(page.field.width), Math.round(page.design.width), `${at}: field as wide as Design page`);
      assert(!page.found || page.design.top >= page.found.bottom, `${at}: Design page is under the token found`);
      if (width > 900) assert(page.stage.left >= page.side.right, `${at}: the pouch stands beside the form`);
      else assert(page.stage.bottom <= page.field.top, `${at}: the pouch stands above the field`);
      assert(page.design.bottom <= page.floor, `${at}: Design page is above the tab bar (${page.design.bottom} > ${page.floor})`);
      if (state === "saved") {
        assert.deepEqual(page.pages, ["Bonk Pack Room Published", "Moonfrog Draft"], at);
      } else if (state === "wallet") {
        assert(page.showPages, `${at}: a connected wallet can show its pages`);
        assert.equal(page.connect, undefined, `${at}: no Verify access before a mint`);
      } else {
        assert.equal(page.pages.length, 0, at);
        assert.equal(page.connect, "Connect to verify access", at);
        assert.equal(page.noWallet, "Connect your wallet to see the pages you saved.", at);
      }
      if (process.env.SHOT_DIR) await tab.shot(join(process.env.SHOT_DIR, `creator-entry-${state}-${width}x${height}.png`));
      checks++;
      console.log("PASS", at);
    }
  }
  console.log(`${checks} of ${checks} creator entry screens pass`);
} finally {
  browser.stop();
}
