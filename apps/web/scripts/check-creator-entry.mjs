// The creator entry's fixtures at desktop and phone sizes: the two lines come before the field, the token found
// comes before Preview, and the form fits. ui-baseline compares the phone sizes; this also holds the desktop one.
// BASE_URL=http://localhost:<port> [SHOT_DIR=<folder>] node scripts/check-creator-entry.mjs
import assert from "node:assert/strict";
import { join } from "node:path";
import { openTab, startChromium } from "./cdp.mjs";

const base = process.env.BASE_URL ?? "http://localhost:3111";
const states = ["empty", "looking", "found", "found-no-logo", "unknown", "unavailable", "invalid"];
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
        await tab.waitFor('!!document.querySelector(".creator-entry form") && document.fonts.status === "loaded"', 60000),
        `${state} never drew`,
      );
      const page = await tab.js(`(() => {
        const box = (el) => el && el.getBoundingClientRect().toJSON();
        const lines = [...document.querySelectorAll(".creator-entry > p")];
        const field = document.querySelector(".creator-entry [name=mint]");
        const found = document.querySelector(".mint-found");
        const preview = document.querySelector(".mint-line .btn");
        const before = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
        return {
          lines: lines.length,
          linesFirst: lines.every((p) => before(p, field)),
          foundFirst: !found || before(found, preview),
          fits: document.documentElement.scrollWidth <= innerWidth,
          label: field.closest("label").firstChild.textContent.trim(),
          field: box(field),
          found: box(found),
          preview: box(preview),
        };
      })()`);
      const at = `${state} ${width}x${height}`;
      assert.equal(page.lines, 2, `${at}: two lines`);
      assert(page.linesFirst, `${at}: the lines come before the field`);
      assert.equal(page.label, "Token mint address", at);
      assert(page.foundFirst, `${at}: the token found comes before Preview`);
      assert(page.fits, `${at}: fits the window`);
      if (width > 560) {
        assert(page.preview.left >= page.field.right, `${at}: Preview stands beside the field`);
        assert(!page.found || page.found.top >= page.field.bottom, `${at}: the token found is under the field`);
      } else {
        assert.equal(Math.round(page.field.width), Math.round(page.preview.width), `${at}: field as wide as Preview`);
        assert(!page.found || page.preview.top >= page.found.bottom, `${at}: Preview is under the token found`);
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
