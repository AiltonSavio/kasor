// The wait (Borrow, bet, Repay, sale) covers the whole screen, at the top of the page and with it scrolled (ticket 175).
//   BASE_URL=http://localhost:<port> [SHOT_DIR=<folder>] [CDP_URL=http://localhost:9444] node scripts/check-wait-cover.mjs
// For each wait fixture on /dev/screens, at 390x844 and 360x640, at the top and after a gesture scrolled the screen under
// it (the wait set aside meanwhile, as the Player scrolls the ticket before pressing), it checks that
// the layer reaches the bottom of the largest viewport (100lvh: the screen once a phone browser's bars have retracted),
// that every corner and the ticket's Place bet hit the layer, that the ticket under it is inert, and that the layer's
// column, with its buttons, fits the small viewport (100svh: the screen with the bars showing).
// A desktop Chromium has no bars, so there 100svh, 100lvh and the screen are one height. The fault only shows in a phone
// browser: with CDP_URL (after `adb forward tcp:9444 localabstract:chrome_devtools_remote`, the phone's screen on) it runs
// in the phone's own browser at its own size, and BASE_URL must be an address the phone can open. The scroll is a gesture
// in the browser's own input (a finger on a phone), as a phone browser hides its bars for that and not for a script.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openTab, sleep, startChromium } from "./cdp.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:3111";
const SHOTS = process.env.SHOT_DIR;
const PHONE = process.env.CDP_URL;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const SCREENS = [
  "wait-secure-bet",
  "wait-borrow-bet",
  "wait-place-bet",
  "wait-done-bet",
  "wait-failed-bet",
  "wait-borrow-trade",
  "wait-repay-running",
  "wait-repay-done",
  "wait-sell-running",
];
const SIZES = PHONE ? [undefined] : [{ width: 390, height: 844 }, { width: 360, height: 640 }];

let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};

const MEASURE = `(() => {
  const layer = document.querySelector(".card-wait:not(.card-wait-cover)");
  const probe = (unit) => {
    const el = document.createElement("div");
    el.style.cssText = "position:fixed;top:0;left:0;width:1px;visibility:hidden;pointer-events:none;height:100" + unit;
    document.body.append(el);
    const bottom = el.getBoundingClientRect().bottom;
    el.remove();
    return bottom;
  };
  const w = innerWidth, h = innerHeight;
  const box = layer.getBoundingClientRect();
  const points = [[1, 1], [w - 1, 1], [1, h - 1], [w - 1, h - 1], [w / 2, h - 1]];
  const under = [...document.querySelectorAll(".pinned-bar button")];
  for (const b of under) {
    const r = b.getBoundingClientRect();
    if (r.bottom > 0 && r.top < h) points.push([r.left + r.width / 2, Math.min(h - 1, r.top + r.height / 2)]);
  }
  const uncovered = points.filter(([x, y]) => !layer.contains(document.elementFromPoint(x, y))).map((p) => p.map(Math.round).join(","));
  const column = layer.querySelector(".card-wait-column");
  const actions = layer.querySelector(".card-wait-actions");
  return {
    scrollY: Math.round(scrollY),
    under: !!document.querySelector(".screen-under-wait > *"),
    h, svh: probe("svh"), lvh: probe("lvh"),
    top: box.top, left: box.left, right: box.right, bottom: box.bottom, w,
    uncovered,
    reachable: under.filter((b) => !b.closest("[inert]")).map((b) => b.textContent.trim()),
    underCount: under.length,
    columnBottom: column ? column.getBoundingClientRect().bottom : null,
    actionsBottom: actions ? actions.getBoundingClientRect().bottom : null,
  };
})()`;

const chromium = PHONE ? undefined : await startChromium({ name: "wait-cover" });
try {
  const tab = await openTab(PHONE ?? chromium.cdpUrl, "about:blank");
  for (const size of SIZES) {
    if (size) {
      await tab.send("Emulation.setDeviceMetricsOverride", { ...size, deviceScaleFactor: 2, mobile: true });
      await tab.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    }
    for (const screen of SCREENS) {
      await tab.send("Page.navigate", { url: new URL(`/dev/screens/${screen}`, BASE).href });
      const where = `${screen} ${size ? `${size.width}x${size.height}` : "phone"}`;
      if (!(await tab.waitFor("document.readyState === 'complete' && !!document.querySelector('.card-wait:not(.card-wait-cover)')", 60_000))) {
        check(`${where}: the wait shows`, false);
        continue;
      }
      await sleep(600);
      for (const scrolled of [false, true]) {
        if (scrolled) {
          // The Player scrolls the ticket, then presses: the wait is set aside while a finger scrolls the page under it.
          const { w, h } = await tab.js(`(() => {
            document.querySelector(".card-wait").style.display = "none";
            for (const el of document.querySelectorAll(".screen-under-wait")) el.inert = false;
            return { w: innerWidth, h: innerHeight };
          })()`);
          await tab.send("Input.synthesizeScrollGesture", {
            x: Math.round(w / 2),
            y: Math.round(h * 0.7),
            yDistance: -Math.round(h * 0.6),
            gestureSourceType: "default",
          });
          await sleep(600);
          await tab.js(`(() => {
            document.querySelector(".card-wait").style.display = "";
            for (const el of document.querySelectorAll(".screen-under-wait")) el.inert = true;
          })()`);
          await sleep(400);
        }
        const m = await tab.js(MEASURE);
        if (scrolled && m.scrollY === 0) {
          if (m.under) check(`${where}: a gesture scrolls the ticket under the wait`, false);
          else console.log(`note  ${where}: nothing under the wait to scroll`);
          continue;
        }
        const at = `${where} ${scrolled ? `scrolled to ${m.scrollY}` : "at the top"}`;
        if (SHOTS) await tab.shot(join(SHOTS, `${screen}-${size ? size.width : "phone"}-${scrolled ? "scrolled" : "top"}.png`));
        check(
          `${at}: the layer covers the largest screen`,
          m.top <= 0 && m.left <= 0 && m.right >= m.w && m.bottom >= Math.max(m.h, m.lvh) - 0.5,
          `layer ${Math.round(m.top)}..${Math.round(m.bottom)}, screen ${m.h}, 100svh ${Math.round(m.svh)}, 100lvh ${Math.round(m.lvh)}`,
        );
        check(`${at}: every corner and the ticket's buttons hit the layer`, m.uncovered.length === 0, m.uncovered.join(" "));
        if (m.underCount) check(`${at}: the ticket under it is out of reach`, m.reachable.length === 0, m.reachable.join(", "));
        check(
          `${at}: the column and its buttons fit the small viewport`,
          m.columnBottom !== null && m.columnBottom <= m.svh + 0.5 && (m.actionsBottom ?? 0) <= m.svh + 0.5,
          `column bottom ${m.columnBottom === null ? "none" : Math.round(m.columnBottom)}, actions bottom ${m.actionsBottom === null ? "none" : Math.round(m.actionsBottom)}, 100svh ${Math.round(m.svh)}`,
        );
      }
    }
  }
  await tab.close();
} finally {
  chromium?.stop();
}
console.log(failed ? `${failed} FAILED` : "PASS");
process.exit(failed ? 1 : 0);
