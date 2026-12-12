// Run against a local devnet server. No wallet or transactions required.
import assert from "node:assert/strict";
import { openTab, startChromium, STORIES_SEEN } from "./cdp.mjs";

const base = process.env.BASE_URL ?? "http://localhost:3112";
const browser = await startChromium({ name: "navigation" });
try {
  for (const hidden of ["", "predictions"]) {
    const tab = await openTab(browser.cdpUrl, "about:blank");
    const { send, js, waitFor } = tab;
    await send("Page.addScriptToEvaluateOnNewDocument", {
      source: `${STORIES_SEEN}
        new MutationObserver((_, observer) => {
          if (!document.documentElement) return;
          document.documentElement.setAttribute("data-hide", "${hidden}");
          observer.disconnect();
        }).observe(document, {childList:true});`,
    });
    for (const [width, height] of [[360, 640], [390, 844], [1440, 900]]) {
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 900 });
      const nav = width < 900 ? ".tabbar" : ".header-nav";
      const links = `[...document.querySelectorAll('${nav} a')]`;
      const positions = `location.pathname === '/predictions/positions' && document.body.innerText.includes('Connect a wallet to see your positions')`;
      await send("Page.navigate", { url: base + "/predictions/positions" });
      assert(await waitFor(positions), "positions bookmark");
      assert.equal(await js('document.documentElement.getAttribute("data-hide")'), hidden);
      assert.deepEqual(await js(`${links}.map(a => [a.pathname, a.ariaCurrent, a.checkVisibility()])`), [["/", null, true], ["/cards", null, true]]);
      if (width < 900) {
        assert.deepEqual(await js(`${links}.map(a => a.getBoundingClientRect().width)`), [width / 2, width / 2]);
      }
      await js(`${links}[0].focus()`);
      await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", windowsVirtualKeyCode: 9 });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", windowsVirtualKeyCode: 9 });
      assert(await js(`document.activeElement === ${links}[1]`), "Tab to Your Cards");
      await js("document.activeElement.click()");
      assert(await waitFor(`location.pathname === '/cards' && ${links}[1]?.ariaCurrent === 'page'`), "Your Cards");
      await js("history.back()");
      assert(await waitFor(`${positions} && ${links}.every(a => !a.ariaCurrent)`), "Back to positions");
      await send("Page.navigate", { url: base + "/dev/screens/home" });
      assert(await waitFor(`document.querySelector('.pack-title') && ${links}[0]?.ariaCurrent === 'page'`), "Packs");
      assert.equal(await js('document.querySelectorAll(".home-markets, a[href=\'/predictions\']").length'), 0);
      console.log("PASS", width, height, hidden || "default");
    }
    await tab.close();
  }
} finally {
  browser.stop();
}
