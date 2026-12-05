import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openTab, sleep, startChromium, STORIES_SEEN } from "./cdp.mjs";

const base = process.env.BASE_URL ?? "http://localhost:3111";
const output = process.env.SHOT_DIR;
if (output) mkdirSync(output, { recursive: true });
const browser = await startChromium({ name: "split-screens" });
const tab = await openTab(browser.cdpUrl, "about:blank");
try {
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });
  await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  for (const [width, height] of [[390, 844], [1440, 900]]) {
    await tab.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    for (const state of ["choose", "filling", "filling-visitor", "buying", "refunded", "won", "lost", "decided"]) {
      const path = `/dev/screens/split-${state}`;
      await tab.send("Page.navigate", { url: base + path });
      assert(await tab.waitFor(`location.pathname === ${JSON.stringify(path)} && !!document.querySelector(".split-answers, .split-status, .split-verdict")`), path);
      const connected = state !== "choose" && state !== "decided";
      assert.equal(await tab.js('Boolean(document.querySelector("header button[aria-label^=Account]"))'), connected, `${state}: wallet in header`);
      if (state === "filling" || state === "filling-visitor") {
        assert(await tab.js('Boolean(document.querySelector(".split-invite.sweep"))'), "Share invite sweeps");
        const verb = state === "filling" ? "Invite" : "Take";
        assert(await tab.js(`Boolean(document.querySelector('button.split-seat[aria-label^="${verb}"]'))`), `${state}: seat action`);
      }
      await tab.js("document.fonts.ready.then(() => true)");
      if (state === "won" || state === "lost") {
        // Ticket 162: a result's actions are pressable where the screen opens, none under the phone's tab bar.
        const covered = await tab.js(`[...document.querySelectorAll(".split-actions a, .split-actions button")]
          .filter((el) => {
            const r = el.getBoundingClientRect();
            const hit = (y) => el.contains(document.elementFromPoint(r.left + r.width / 2, y));
            return r.bottom > innerHeight || !hit(r.top + 2) || !hit(r.bottom - 2);
          })
          .map((el) => el.textContent)`);
        assert.deepEqual(covered, [], `${state} ${width}x${height}: actions covered or below the fold`);
        assert.equal(await tab.js('document.querySelectorAll(".split-actions a").length'), state === "won" ? 2 : 1, `${state}: its actions`);
      }
      if (output) await tab.shot(join(output, `split-${state}-${width}x${height}.png`));
      console.log(`PASS ${state} ${width}x${height}`);
    }
  }
  // Ticket 156: on a phone, tapping a seat to share it must not stop the seats turning.
  await tab.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
  await tab.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await tab.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await tab.send("Page.navigate", { url: `${base}/dev/screens/split-filling` });
  assert(await tab.waitFor('!!document.querySelector(\'button.split-seat[aria-label^="Invite"]\')'), "a seat to share");
  const place = 'document.querySelector(".seat-orbit-seat").style.transform';
  const moves = async () => {
    const before = await tab.js(place);
    await sleep(700);
    return before !== (await tab.js(place));
  };
  assert(await moves(), "the seats turn before the tap");
  const at = await tab.js(
    '(() => { const r = document.querySelector(\'button.split-seat[aria-label^="Invite"]\').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()',
  );
  await tab.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
  await tab.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await sleep(400);
  assert(await tab.js('document.activeElement?.classList.contains("split-seat") === true'), "the tapped seat keeps the focus");
  assert(await moves(), "the seats keep turning after a seat is tapped to share it");
  if (output) await tab.shot(join(output, "split-filling-after-share-390x844.png"));
  console.log("PASS the seats keep turning after a tap");
} finally {
  await tab.close();
  browser.stop();
}
