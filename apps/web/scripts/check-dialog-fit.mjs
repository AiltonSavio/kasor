// BASE_URL=http://localhost:3111 node scripts/check-dialog-fit.mjs (devnet build)
import assert from "node:assert/strict";
import { openTab, startChromium } from "./cdp.mjs";

const base = process.env.BASE_URL ?? "http://localhost:3111";
const browser = await startChromium({ name: "dialog-fit" });
try {
  const tab = await openTab(browser.cdpUrl, "about:blank");
  const viewport = (height) => tab.send("Emulation.setDeviceMetricsOverride", {
    width: 1440, height, deviceScaleFactor: 1, mobile: false,
  });
  const go = (path) => tab.send("Page.navigate", { url: base + path });
  async function click(selector, label) {
    const button = `[...document.querySelectorAll(${JSON.stringify(selector)})].find(b => b.textContent.trim() === ${JSON.stringify(label)})`;
    assert(await tab.waitFor(`!!(${button}) && Object.keys(${button}).some(k => k.startsWith("__reactProps"))`), label);
    await tab.js(`(${button}).click()`);
  }
  async function checkFit(lastSelector) {
    const selector = "dialog[open] " + lastSelector;
    assert(await tab.waitFor(`!!document.querySelector(${JSON.stringify(selector)})`), selector);
    const result = await tab.js(`(async () => {
      const last = document.querySelector(${JSON.stringify(selector)});
      const d = last.closest("dialog"), body = d.querySelector(".dialog-body");
      await document.fonts.ready;
      await Promise.all(d.getAnimations().map(a => a.finished));
      body.scrollTop = body.scrollHeight;
      const box = d.getBoundingClientRect();
      const foot = d.querySelector(".connect-foot");
      return { title: d.getAttribute("aria-label"), height: Math.round(box.height),
        gap: Math.round(box.bottom - last.getBoundingClientRect().bottom),
        spaceBeforeFooter: foot ? parseFloat(getComputedStyle(foot).marginTop) : 0,
        fits: box.top >= 0 && box.bottom <= innerHeight, scrolls: body.scrollHeight > body.clientHeight };
    })()`);
    console.log(result);
    if (!result.fits || result.gap < 0 || result.gap > 32 || result.spaceBeforeFooter > 1) process.exitCode = 1;
    return result;
  }

  await viewport(900);
  await go("/predictions");
  await click(".site-header button", "Connect wallet");
  await checkFit(".connect-foot p");
  // Restore a fresh throwaway wallet in this browser so the real Account opens without requesting starter funds.
  await tab.js(`localStorage.setItem("card-margin:demo-wallet", JSON.stringify([...crypto.getRandomValues(new Uint8Array(32))]));
    localStorage.setItem("card-margin:wallet", "demo");`);
  await go("/predictions");
  assert(await tab.waitFor('!!document.querySelector(".account-menu .btn.chip")'));
  await tab.js('document.querySelector(".account-menu .btn.chip").click()');
  await click('[role="menuitem"]', "Balance and funds");
  await checkFit(".account-out");
  await go("/dev/screens/predict-moved");
  await checkFit(".bet-confirm .actions button:last-child");
  await go("/dev/screens/sale-confirm");
  await checkFit(".sale-confirm .actions button:last-child");
  await go("/dev/screens/share");
  await click("button", "Share");
  await checkFit(".share-save a");
  await viewport(420);
  assert((await checkFit(".share-save a")).scrolls, "the long share dialog scrolls on a short desktop");
} finally {
  browser.stop();
}
