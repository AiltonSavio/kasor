// Run against the deployed Worker to include the zone's browser caching policy.
import assert from "node:assert/strict";
import { openTab, sleep, startChromium } from "./cdp.mjs";

const base = new URL(process.env.BASE_URL).origin;
const browser = await startChromium({ name: "public-browser-cache" });
try {
  const tab = await openTab(browser.cdpUrl, "about:blank");
  await tab.send("Page.navigate", { url: base + "/offline.html" });
  assert(await tab.waitFor(`location.origin === ${JSON.stringify(base)} && document.readyState === "complete"`));
  const read = () => tab.js(`(async () => {
    const url = new URL("/api/packs/pokemon_25?view=pulls", location.origin).href;
    performance.clearResourceTimings();
    const response = await fetch(url);
    await response.arrayBuffer();
    await new Promise(requestAnimationFrame);
    return {
      status: response.status, policy: response.headers.get("cache-control"),
      edge: response.headers.get("cf-cache-status"), transfer: performance.getEntriesByName(url).at(-1)?.transferSize
    };
  })()`);

  await tab.send("Network.enable");
  let first;
  for (let attempt = 0; attempt < 8; attempt++) {
    await tab.send("Network.clearBrowserCache");
    first = await read();
    if (first.edge === "HIT") break;
    await sleep(300);
  }
  console.log("First edge hit", first);
  assert.equal(first.edge, "HIT", "No edge hit observed");
  assert.equal(first.status, 200);
  assert.match(first.policy, /(?:^|,\s*)max-age=0(?:,|$)/);
  assert.match(first.policy, /(?:^|,\s*)s-maxage=[1-9]\d*(?:,|$)/);
  await sleep(64000);
  const later = await read();
  console.log("Same browser after the pack lifetime", later);
  assert.equal(later.status, 200);
  assert(later.transfer > 0, "The browser reused an expired pack response without a network request");
  assert.match(later.policy, /(?:^|,\s*)max-age=0(?:,|$)/);
} finally {
  browser.stop();
}
