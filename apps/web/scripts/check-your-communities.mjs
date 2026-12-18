// @ts-check
// Your communities opens for a connected wallet without a signed request; choosing the Drafts tab is what signs.
// A signed action is always a POST to the pages API, so the script counts those. Devnet only (it uses the demo wallet).
import assert from "node:assert/strict";
import { openTab, press, requireBaseUrl, STORIES_SEEN, startChromium } from "./cdp.mjs";

const base = requireBaseUrl(process.env.BASE_URL);
const COUNT_SIGNED = `window.signedAsks = 0;
const plain = window.fetch;
window.fetch = (input, init) => {
  const url = typeof input === "string" ? input : (input.url ?? String(input));
  if (init?.method === "POST" && new URL(url, location.href).pathname === "/api/checkout/pages") window.signedAsks += 1;
  return plain(input, init);
};`;
const browser = await startChromium({ name: "your-communities" });
try {
  const tab = await openTab(browser.cdpUrl, "about:blank");
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN + COUNT_SIGNED });
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ]) {
    await tab.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      mobile: width < 500,
      deviceScaleFactor: 1,
    });
    await tab.send("Page.navigate", { url: base });
    if (width === 1440) {
      // The check spends nothing, so it does not wait for the starter drip.
      await press(tab, "Connect wallet");
      await press(tab, "Try with a demo wallet");
      assert(
        await tab.waitFor("!!document.querySelector('.account-menu')", 60000),
        "The demo wallet connected",
      );
    }
    await tab.send("Page.navigate", { url: `${base}/token-pack/pages` });
    assert(
      await tab.waitFor(
        `document.querySelector("#pages-tab-published")?.getAttribute("aria-selected") === "true"`,
        60000,
      ),
      `${width}: the screen opens on Published`,
    );
    assert(
      await tab.waitFor(
        "performance.getEntriesByType('resource').some(r=>r.name.includes('/api/checkout/pages?publishedBy=') && r.responseStatus===200)",
        30000,
      ),
      `${width}: the published list was read`,
    );
    await new Promise((r) => setTimeout(r, 3000));
    assert.equal(await tab.js("window.signedAsks"), 0, `${width}: nothing was signed on arrival`);
    assert(
      await tab.js(
        `document.querySelector(".my-pages h2")?.textContent.includes("published a token community")`,
      ),
      `${width}: the empty screen claims only what was read`,
    );
    await tab.js(`document.querySelector("#pages-tab-drafts").click()`);
    assert(
      await tab.waitFor(
        `document.querySelector("#pages-panel")?.textContent.includes("You have no drafts.")`,
        30000,
      ),
      `${width}: the signed list arrived, empty`,
    );
    assert.equal(await tab.js("window.signedAsks"), 2, `${width}: one challenge and one signed list`);
    console.log(`PASS ${width}x${height}: arrival signs nothing, the Drafts tab signs once`);
  }
} finally {
  browser.stop();
}
