// BASE_URL=http://localhost:3111 [SHOT_DIR=<folder>] pnpm exec tsx scripts/check-pack-names.mjs
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { MIXED_NAMES, PACK_NAMES } from "../src/lib/packNames.ts";
import { packPath } from "../src/lib/routes.ts";
import { attachTab, startChromium } from "./cdp.mjs";

const base = process.env.BASE_URL ?? "http://localhost:3111";
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });

const response = await fetch(new URL("/api/packs", base));
assert.ok(response.ok, `Catalogue returned HTTP ${response.status}`);
const { packs } = await response.json();
assert.ok(packs.length, "The live catalogue is empty");
assert.equal(new Set(packs.map((pack) => pack.name)).size, packs.length, "Duplicate live pack names");
console.log(`PASS  ${packs.length} live packs have distinct names`);

const names = [...new Set([...Object.values(PACK_NAMES), ...Object.values(MIXED_NAMES), ...packs.map((p) => p.name)])];

// Exercise the actual heading and its layout with every name, including machines
// that only list on the other network. Restore the selected pack before taking a screenshot.
function measureTitles(selector, candidates) {
  const title = document.querySelector(selector);
  const text = title.firstChild;
  if (title.childNodes.length !== 1 || text?.nodeType !== Node.TEXT_NODE) {
    throw new Error(`Expected a plain text heading at ${selector}`);
  }
  const original = text.data;
  const range = document.createRange();
  const failures = [];
  try {
    for (const name of candidates) {
      text.data = name;
      range.selectNodeContents(title);
      const rects = range.getClientRects();
      const box = title.getBoundingClientRect();
      const bounds = title.parentElement.getBoundingClientRect();
      if (rects.length !== 1 || rects[0].width === 0 ||
          rects[0].left < Math.max(0, box.left, bounds.left) - 1 ||
          rects[0].right > Math.min(innerWidth, box.right, bounds.right) + 1) {
        failures.push(name);
      }
    }
  } finally {
    text.data = original;
  }
  return failures;
}

const chromium = await startChromium({ name: "pack-names" });
try {
  const tab = await attachTab(chromium.cdpUrl, "about:blank");
  for (const [width, height] of [[360, 640], [390, 844], [1440, 900]]) {
    const phone = width < 400;
    await tab.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: phone });
    await tab.send("Emulation.setTouchEmulationEnabled", { enabled: phone });
    for (const { screen, path, selector, art } of [
      { screen: "carousel", path: "/", selector: ".pack-info .pack-title", art: ".pack-lift.selected img" },
      { screen: "pack-page", path: packPath(packs[0].code), selector: ".pack-page-main .pack-title", art: ".pack-page-art img" },
    ]) {
      await tab.send("Page.navigate", { url: new URL(path, base).href });
      const ready = await tab.waitFor(`location.pathname === ${JSON.stringify(path)} &&
        document.querySelector(${JSON.stringify(selector)})?.textContent === ${JSON.stringify(packs[0].name)} &&
        document.querySelector(${JSON.stringify(art)})?.naturalWidth > 0`, 60000);
      assert.ok(ready, `${screen} did not show ${packs[0].name} and its art`);
      await tab.js("document.fonts.ready.then(() => true)");
      if (phone) {
        const failures = await tab.js(`(${measureTitles})(${JSON.stringify(selector)}, ${JSON.stringify(names)})`);
        assert.deepEqual(failures, [], `Wrapped or overflowing names on the ${screen}`);
        console.log(`PASS  ${names.length} names fit the ${screen} at ${width}×${height}`);
      }
      if (shots && width !== 360) await tab.shot(join(shots, `${screen}-${width}x${height}.png`));
    }
  }
} finally {
  chromium.stop();
}
