// Exercise the shared checkout picker with a mouse using the funded market fixture.
import assert from "node:assert/strict";
import { openTab, startChromium, STORIES_SEEN, WITH_MOUSE } from "./cdp.mjs";

const base = process.env.BASE_URL ?? "http://localhost:3111";
const browser = await startChromium({ name: "checkout-cards", args: [WITH_MOUSE] });
try {
  const tab = await openTab(browser.cdpUrl, "about:blank");
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });
  await tab.send("Emulation.setDeviceMetricsOverride", {
    width: 1440, height: 900, deviceScaleFactor: 1, mobile: false,
  });
  await tab.send("Page.navigate", { url: base + "/dev/screens/market-sheet-wallet" });
  assert(await tab.waitFor("!!document.querySelector('dialog[open] .split-pay-card')"));
  for (const type of ["keyDown", "keyUp"]) {
    await tab.send("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  }
  assert(await tab.waitFor("!document.querySelector('dialog[open]')"));

  const panel = "(document.querySelector('dialog[open] .split-pay') ?? document.querySelector('.bet-panel .split-pay, .split-panel .split-pay'))";
  const row = panel + ".querySelector('.split-pay-cards')";
  const previous = panel + ".querySelector('[aria-label=\"Previous payment options\"]')";
  const next = panel + ".querySelector('[aria-label=\"Next payment options\"]')";
  const wallet = row + ".firstElementChild";
  const last = row + ".lastElementChild";

  async function click(el) {
    const { x, y, hit } = await tab.js(`(() => {
      const el = ${el}, r = el.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      return { x, y, hit: el.contains(document.elementFromPoint(x, y)) };
    })()`);
    assert(hit, "the control must be visible to the mouse");
    for (const type of ["mousePressed", "mouseReleased"]) {
      await tab.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    }
  }

  await tab.js(`${row}.scrollIntoView({block: 'center', behavior: 'instant'})`);
  assert(await tab.js(`${row}.scrollWidth > ${row}.clientWidth`), "fixture has offscreen payment options");
  assert(await tab.waitFor(`${previous}?.disabled && ${next} && !${next}.disabled`, 2500), "forward navigation is available at the start");
  await click(next);
  assert(await tab.waitFor(`${next}.disabled && !${previous}.disabled`));
  assert(await tab.js(`${wallet}.getAttribute('aria-pressed') === 'true'`), "browsing preserves the payment source");
  await click(last);
  assert(await tab.waitFor(`${last}.getAttribute('aria-pressed') === 'true'`));
  await click(previous);
  assert(await tab.waitFor(`${previous}.disabled && !${next}.disabled`));
  await click(wallet);
  assert(await tab.waitFor(`${wallet}.getAttribute('aria-pressed') === 'true'`));
  console.log("PASS: reached the last Card, selected it and returned to Wallet by mouse");
  await tab.send("Emulation.setDeviceMetricsOverride", {
    width: 320, height: 840, deviceScaleFactor: 1, mobile: false,
  });
  await tab.send("Page.navigate", { url: base + "/dev/screens/split-choose-pay" });
  assert(await tab.waitFor("!!document.querySelector('.split-pay-card')"));
  assert(await tab.waitFor(`${previous}?.disabled && ${next} && !${next}.disabled`));
  await tab.js(`${next}.scrollIntoView({block: 'center', behavior: 'instant'})`);
  await click(next);
  assert(await tab.waitFor(`${next}.disabled`));
  await click(last);
  assert(await tab.waitFor(`${last}.getAttribute('aria-pressed') === 'true'`));
  await tab.send("Emulation.setDeviceMetricsOverride", {
    width: 1440, height: 900, deviceScaleFactor: 1, mobile: false,
  });
  assert(await tab.waitFor(`${row}.clientWidth >= ${row}.scrollWidth && !${next}`));
  console.log("PASS: Pack Split's last Card is selectable and the arrows disappear when all tiles fit");

  await tab.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  await tab.send("Emulation.setDeviceMetricsOverride", {
    width: 360, height: 640, deviceScaleFactor: 2, mobile: true,
  });
  await tab.send("Page.navigate", { url: base + "/dev/screens/market-sheet-wallet" });
  assert(await tab.waitFor("!!document.querySelector('dialog[open] .split-pay-card')"));
  await tab.js("document.fonts.ready.then(() => Promise.all(document.querySelector('dialog[open]').getAnimations().map(a => a.finished))).then(() => true)");
  const { x, y } = await tab.js(`(() => {
    const r = ${row}.getBoundingClientRect();
    const x = Math.min(innerWidth, r.right) - 35, y = r.top + r.height / 2;
    if (!${row}.contains(document.elementFromPoint(x, y))) throw new Error("swipe starts outside the payment row");
    return { x, y };
  })()`);
  await tab.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let dx = 20; dx <= 200; dx += 20) {
    await tab.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x - dx, y }] });
  }
  await tab.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  assert(await tab.waitFor(`${row}.scrollLeft > 0 && ${next}?.disabled`));
  assert(await tab.js(`${next}.getClientRects().length === 0`));
  const point = await tab.js(`(() => {
    const r = ${last}.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  await tab.tapAt(point.x, point.y);
  assert(await tab.waitFor(`${last}.getAttribute('aria-pressed') === 'true'`));
  console.log("PASS: swiped and selected the last Card in the phone bet sheet");
} finally {
  await browser.stop();
}
