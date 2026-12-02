// Check the same Pack Split views as ui-baseline at phone and desktop sizes, and optionally save the ticket screenshots.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openTab, startChromium, STORIES_SEEN } from "./cdp.mjs";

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
      if (output) await tab.shot(join(output, `split-${state}-${width}x${height}.png`));
      console.log(`PASS ${state} ${width}x${height}`);
    }
  }
} finally {
  await tab.close();
  browser.stop();
}
