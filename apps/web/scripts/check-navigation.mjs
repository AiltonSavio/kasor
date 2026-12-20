// @ts-check
// Run against a local devnet server. No wallet or transactions required.

import assert from "node:assert/strict";
import { mintPath } from "../src/lib/routes.ts";
import { openTab, STORIES_SEEN, startChromium } from "./cdp.mjs";

const base = process.env.BASE_URL ?? "http://localhost:3112";
const browser = await startChromium({ name: "navigation" });
try {
  for (const hidden of ["", "perps"]) {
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
    for (const [width, height] of [
      [360, 640],
      [390, 844],
      [1440, 900],
    ]) {
      await send("Emulation.setDeviceMetricsOverride", {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: width < 900,
      });
      const nav = width < 900 ? ".tabbar" : ".header-nav";
      const links = `[...document.querySelectorAll('${nav} a')]`;
      const home = `location.pathname === "/" && ${links}.length === 4 && ${links}[0].ariaCurrent === "page"`;
      await send("Page.navigate", { url: `${base}/predictions/positions` });
      assert(await waitFor(home), "positions bookmark redirects to Discovery");
      assert.equal(await js('document.documentElement.getAttribute("data-hide")'), hidden);
      assert.deepEqual(await js(`${links}.map(a => [a.pathname, a.ariaCurrent, a.checkVisibility()])`), [
        ["/", "page", true],
        ["/tokens", null, true],
        ["/cards", null, true],
        ["/token-pack/pages", null, true],
      ]);
      if (width < 900) {
        assert.deepEqual(await js(`${links}.map(a => a.getBoundingClientRect().width)`), [
          width / 4,
          width / 4,
          width / 4,
          width / 4,
        ]);
      }
      await js(`${links}[0].focus()`);
      await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", windowsVirtualKeyCode: 9 });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", windowsVirtualKeyCode: 9 });
      assert(await js(`document.activeElement === ${links}[1]`), "Tab to Tokens");
      await js("document.activeElement.click()");
      assert(
        await waitFor(`location.pathname === '/tokens' && ${links}[1]?.ariaCurrent === 'page'`),
        "Tokens",
      );
      await js("history.back()");
      assert(await waitFor(home), "Back to Discovery");
      await send("Page.navigate", { url: `${base}/` });
      assert(await waitFor(`document.querySelector('#tk-q') && ${links}[0]?.ariaCurrent === 'page'`), "Home");
      assert.equal(
        await js("document.querySelectorAll(\".home-markets, a[href='/predictions']\").length"),
        0,
      );
      console.log("PASS", width, height, hidden || "default");
    }
    await tab.close();
  }
  // Your communities: always the fourth destination, lit on the creator screens; with no wallet a tap asks for one first.
  const tab = await openTab(browser.cdpUrl, "about:blank");
  const { send, js, waitFor } = tab;
  await send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });
  const tabs = `[...document.querySelectorAll('.tabbar a')]`;
  /** @param {string} links */
  const hydrated = (links) =>
    `${links}.length === 4 && Object.keys(${links}[3]).some((k) => k.startsWith("__reactProps"))`;
  for (const [width, height] of [
    [360, 640],
    [390, 844],
  ]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });
    for (const [screen, current] of [
      ["home", null],
      ["your-pages", "page"],
      ["studio-phone", "true"],
    ]) {
      await send("Page.navigate", { url: screen === "home" ? `${base}/` : `${base}/dev/screens/${screen}` });
      assert(
        await waitFor(`${hydrated(tabs)} && ${tabs}[3].ariaCurrent === ${JSON.stringify(current)}`),
        `${screen}: Your communities is the fourth tab`,
      );
      await js("document.fonts.ready.then(() => true)");
      const bar = await js(
        `${tabs}.map(a => { const r = a.getBoundingClientRect(); const range = document.createRange(); range.selectNodeContents(a.lastChild); const text = range.getBoundingClientRect(); return { path: a.pathname, label: a.textContent, current: a.ariaCurrent, width: r.width, height: r.height, lines: range.getClientRects().length, inside: text.left >= r.left && text.right <= r.right, icon: a.querySelector('svg')?.getBoundingClientRect().width }; })`,
      );
      assert.deepEqual(
        bar.map(/** @param {{path:string,label:string}} t */ (t) => [t.path, t.label]),
        [
          ["/", "Home"],
          ["/tokens", "Tokens"],
          ["/cards", "Your Cards"],
          ["/token-pack/pages", "Communities"],
        ],
      );
      // On a phone the page editor's Publish bar stands in for the tab bar.
      const shown = await js("document.querySelector('.tabbar').checkVisibility()");
      assert.equal(shown, screen !== "studio-phone", `${screen}: the tab bar shows`);
      for (const t of shown ? bar : []) {
        assert.equal(t.width, width / 4, `${t.label}: a quarter of the bar`);
        assert(t.height >= 44, `${t.label}: 44 px tall`);
        assert(t.lines === 1 && t.inside, `${t.label}: one line, inside its tab`);
        assert.equal(t.icon, 24, `${t.label}: its icon`);
      }
      assert.equal(
        await js("document.documentElement.scrollWidth <= document.documentElement.clientWidth"),
        true,
        "no sideways scroll",
      );
      if (process.env.SHOT_DIR && screen !== "studio-phone") {
        await new Promise((r) => setTimeout(r, 1000));
        await tab.shot(`${process.env.SHOT_DIR}/your-tokens-tab-${screen}-${width}x${height}.png`);
      }
    }
    await send("Page.navigate", { url: `${base}/` });
    assert(await waitFor(hydrated(tabs)));
    await js(`${tabs}[3].click()`);
    assert(
      await waitFor(
        `document.querySelectorAll('dialog[open]').length === 1 && /wallet/i.test(document.querySelector('dialog[open]').textContent)`,
        5000,
      ),
      "no wallet: the tab opens the connect dialog",
    );
    assert.equal(await js("location.pathname"), "/", "and does not leave the screen");
    console.log("PASS", width, height, "Your communities tab");
  }
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send("Page.navigate", { url: `${base}/` });
  const header = `[...document.querySelectorAll('.header-nav a')]`;
  assert(
    await waitFor(
      `${hydrated(header)} && ${header}[3].textContent.trim() === 'Your communities' && ${header}[3].pathname === '/token-pack/pages'`,
    ),
    "the header's fourth link",
  );
  assert.equal(await js(`document.querySelector('.tabbar').checkVisibility()`), false);
  await js(`${header}[3].click()`);
  assert(
    await waitFor(`document.querySelectorAll('dialog[open]').length === 1`, 5000),
    "no wallet: the header link opens the connect dialog",
  );
  assert.equal(await js("location.pathname"), "/");
  await send("Page.navigate", { url: `${base}/dev/screens/your-pages` });
  assert(
    await waitFor(`${hydrated(header)} && ${header}[3].ariaCurrent === 'page'`),
    "the header marks Your communities on its screen",
  );
  console.log("PASS", 1440, 900, "Your communities link");
  // Each tab is a place, lit while you are in it: Home on the home screen, Tokens on the list and on a token's page.
  const bonk = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
  const tokenPage = mintPath(bonk);
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ]) {
    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 900,
    });
    const links = width < 900 ? tabs : header;
    const marks = (/** @type {(string | null)[]} */ want) =>
      `${hydrated(links)} && JSON.stringify(${links}.map(a => a.ariaCurrent)) === ${JSON.stringify(JSON.stringify(want))}`;
    await send("Page.navigate", { url: `${base}/` });
    assert(await waitFor(marks(["page", null, null, null])), "the home screen lights Home");
    await send("Page.navigate", { url: base + tokenPage });
    assert(
      await waitFor(
        `location.pathname === '${tokenPage}' && ${links}[1]?.pathname === "/tokens" && ${marks([null, "true", null, null])}`,
      ),
      "a token's page lights Tokens, which leads to the list",
    );
    await js(`${links}[2].click()`);
    assert(
      await waitFor(`location.pathname === '/cards' && ${marks([null, null, "page", null])}`),
      "Your Cards from a token's page",
    );
    await js(`${links}[0].click()`);
    assert(
      await waitFor(
        `location.pathname === '/' && location.search === '' && ${marks(["page", null, null, null])}`,
      ),
      "Home opens the home screen, lit",
    );
    await js("history.back()");
    await js("history.back()");
    assert(
      await waitFor(`location.pathname === '${tokenPage}' && ${marks([null, "true", null, null])}`),
      "Back on the token's page lights Tokens again",
    );
    await js(`${links}[1].click()`);
    assert(
      await waitFor(`location.pathname === '/tokens' && ${marks([null, "page", null, null])}`),
      "Tokens on a token's page goes back to the list",
    );
    console.log("PASS", width, height, "home, the list and a token's page");
  }
  await tab.close();
} finally {
  browser.stop();
}
