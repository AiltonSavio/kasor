// BASE_URL=http://localhost:3111 node scripts/check-sold-receipt.mjs
import assert from "node:assert/strict";
import { openTab, startChromium } from "./cdp.mjs";

const base = process.env.BASE_URL ?? "http://localhost:3111";
const browser = await startChromium({ name: "sold-receipt" });
try {
  const tab = await openTab(browser.cdpUrl, "about:blank");
  for (const [width, height] of [[1896, 943], [390, 844], [360, 640]]) {
    const mobile = width < 600;
    await tab.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
    await tab.send("Page.navigate", { url: base + "/dev/screens/sold?direct" });
    assert(await tab.waitFor('document.querySelector(".rcpt-slab img")?.naturalWidth > 0'));
    await tab.js("document.fonts.ready.then(() => true)");
    const layout = await tab.js(`(() => {
      const rect = (s) => document.querySelector(s).getBoundingClientRect();
      const art = rect(".rcpt-slab img");
      const panel = rect(".rcpt-panel");
      const done = rect(".rcpt-screen .actions a");
      return {
        artWidth: art.width, gap: done.top - panel.bottom, overflows: document.documentElement.scrollWidth > innerWidth,
        centered: Math.abs((art.left + art.right - panel.left - panel.right) / 2) < 2,
        alongside: art.right < panel.left && panel.top < art.bottom,
        payout: document.querySelector(".rcpt-panel").textContent,
        destination: document.querySelector(".rcpt-screen .actions a").getAttribute("href")
      };
    })()`);
    assert(layout.gap >= 8 && layout.gap <= 32, `Gap between receipt and Done: ${layout.gap}px`);
    assert(layout.artWidth >= (mobile ? 130 : 220), `Card width: ${layout.artWidth}px`);
    assert(mobile ? layout.centered : layout.alongside);
    const seal = await tab.js(`(() => {
      const badge = document.querySelector(".rcpt-slab .sale-seal");
      if (!badge) return false;
      const art = document.querySelector(".rcpt-slab img").getBoundingClientRect();
      const seal = badge.getBoundingClientRect();
      const heading = document.querySelector(".rcpt-title").getBoundingClientRect();
      return badge.getAttribute("aria-label") === "Sold for $41.65" &&
        seal.left < art.right && seal.right > art.right &&
        seal.top > art.top + art.height / 2 && seal.top < art.bottom &&
        (seal.right <= heading.left || seal.bottom <= heading.top);
    })()`);
    assert(seal, "The sale price seal overlaps the bottom-right of the Card and clears the heading");
    assert.equal(layout.overflows, false);
    assert.match(layout.payout, /Paid to you\$41\.65/);
    assert.equal(layout.destination, "/cards");
    if (process.env.SHOT_DIR) await tab.shot(`${process.env.SHOT_DIR}/sold-${width}.png`);
    console.log(`PASS ${width}×${height}: ${Math.round(layout.artWidth)}px Card, ${layout.gap}px to Done`);
  }
  await tab.js('document.querySelector(".rcpt-screen .actions a").click()');
  assert(await tab.waitFor('location.pathname === "/cards"'), "Done returns to Your Cards");
  for (const [path, owed] of [["/dev/forfeit/live", "$30.30"], ["/dev/predict/open", "$40.40"]]) {
    await tab.send("Page.navigate", { url: base + path });
    const labels = await tab.waitFor(`(() => {
      const buttons = [...document.querySelectorAll(".action-bar button")].map((b) => b.textContent.trim());
      return [...document.querySelectorAll(".stat-label")].some(el => el.firstChild?.textContent.trim() === "You owe") &&
        buttons.includes("Repay with USDC (${owed})") && buttons.includes("Sell Card to repay");
    })()`);
    assert(labels, `Missing repayment actions on ${path}`);
  }
  console.log("PASS Done navigation and repayment labels on trading and prediction Loans");
  await tab.close();
} finally {
  await browser.stop();
}
