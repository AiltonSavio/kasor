// @ts-check
// Empty Your Cards and its Sold history sheet, in a real browser, at phone and desktop widths.
//   BASE_URL=http://localhost:<port> [SHOT_DIR=<folder for screenshots>] node scripts/check-empty-cards.mjs
// The sheet's rows once took the page's wide layout inside a narrow sheet: this fails when a row spills again.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openTab, reporter, startChromium } from "./cdp.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:3112";
const SHOTS = process.env.SHOT_DIR;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
/** @type {[number,number,boolean][]} */
const SIZES = [
  [1890, 900, false],
  [1440, 900, false],
  [390, 844, true],
  [360, 640, true],
];

const results = reporter("inline");
const check = results.named;

const chromium = await startChromium({ name: "empty-cards" });
try {
  for (const [width, height, mobile] of SIZES) {
    const at = `${width}x${height}`;
    for (const screen of ["owned-empty", "owned-empty-sold"]) {
      const tab = await openTab(chromium.cdpUrl, "about:blank");
      await tab.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
      await tab.send("Page.navigate", { url: `${BASE}/dev/screens/${screen}` });
      const ready = await tab.waitFor(
        `document.querySelector(".vault-empty .btn.primary") && Object.keys(document.querySelector(".vault-empty .btn.primary")).some((k) => k.startsWith("__reactProps"))`,
        90_000,
      );
      check(`${at} ${screen}: the screen draws`, ready);
      if (!ready) {
        await tab.close();
        continue;
      }
      const page = await tab.js(`(() => {
        const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
        const stage = document.querySelector(".vault-empty-stage");
        const button = document.querySelector(".vault-empty .btn.primary");
        const title = document.querySelector(".cards-head h1");
        return {
          vw: document.documentElement.clientWidth, vh: innerHeight, scrollW: document.documentElement.scrollWidth,
          stage: box(stage), art: getComputedStyle(stage).backgroundImage,
          heading: box(document.querySelector(".vault-empty h2")),
          button: box(button), label: button.textContent, marks: button.querySelectorAll("img, .token-mark").length,
          title: box(title), titleLine: parseFloat(getComputedStyle(title).lineHeight),
        };
      })()`);
      /** @param {DOMRect} b */
      const centre = (b) => (b.left + b.right) / 2;
      check(
        `${at} ${screen}: the button says Open a Pack and carries no logo`,
        page.label === "Open a Pack" && page.marks === 0,
        page.label,
      );
      check(`${at} ${screen}: no sideways scroll`, page.scrollW <= page.vw, `${page.scrollW} > ${page.vw}`);
      check(
        `${at} ${screen}: the title stays on one line`,
        page.title.height < page.titleLine * 1.5,
        JSON.stringify(page.title),
      );
      check(
        `${at} ${screen}: slab, heading and button share the window's centre line`,
        [page.stage, page.heading, page.button].every((b) => Math.abs(centre(b) - page.vw / 2) <= 2),
        JSON.stringify([centre(page.stage), centre(page.heading), centre(page.button)]),
      );
      check(
        `${at} ${screen}: the button is on the first screen`,
        page.button.bottom <= page.vh,
        `${page.button.bottom} > ${page.vh}`,
      );
      check(
        `${at} ${screen}: the ${width >= 700 ? "wide" : "phone"} art`,
        page.art.includes(width >= 700 ? "empty-slab-wide" : "empty-slab.webp"),
        page.art,
      );
      if (width >= 700)
        check(
          `${at} ${screen}: the slab's room starts behind the title row`,
          page.stage.top < page.title.bottom,
          JSON.stringify(page.stage),
        );
      if (SHOTS) await tab.shot(join(SHOTS, `${screen}-${at}.png`));

      if (screen === "owned-empty-sold") {
        const hydrated = `Object.keys(document.querySelector(".cards-head .sold-chip") ?? {}).some((k) => k.startsWith("__reactProps"))`;
        const opened =
          (await tab.waitFor(hydrated, 30_000)) &&
          (await tab.js(`(document.querySelector(".cards-head .sold-chip").click(), true)`)) &&
          (await tab.waitFor(`document.querySelectorAll("dialog[open]").length === 1`, 5000));
        check(`${at} sheet: opens from the chip`, opened);
        if (opened) {
          await new Promise((r) => setTimeout(r, 500));
          const sheet = await tab.js(`(() => {
            const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
            const dialog = document.querySelector("dialog[open]");
            const body = dialog.querySelector(".dialog-body");
            const rows = [...dialog.querySelectorAll(".sold-chip-list .yours-row")].map((row) => {
              const name = row.querySelector(".yours-name");
              return {
                row: box(row), name: box(name), nameLine: parseFloat(getComputedStyle(name).lineHeight),
                clipped: name.scrollHeight > name.clientHeight + 1 && name.clientHeight < parseFloat(getComputedStyle(name).lineHeight) * 1.5,
                text: box(row.querySelector(".yours-text")), pill: box(row.querySelector(".yours-tag .pill-tag, .yours-tag > *")),
                result: box(row.querySelector(".yours-result")), thumb: box(row.querySelector(".yours-thumb")),
              };
            });
            return { vw: innerWidth, vh: innerHeight, dialog: box(dialog), bodyScroll: body.scrollWidth, bodyClient: body.clientWidth, rows };
          })()`);
          /**
           * @param {DOMRect} a
           * @param {DOMRect} b
           */
          const apart = (a, b) =>
            a.right <= b.left + 0.5 ||
            b.right <= a.left + 0.5 ||
            a.bottom <= b.top + 0.5 ||
            b.bottom <= a.top + 0.5;
          check(
            `${at} sheet: inside the window`,
            sheet.dialog.left >= 0 && sheet.dialog.right <= sheet.vw && sheet.dialog.bottom <= sheet.vh,
            JSON.stringify(sheet.dialog),
          );
          check(
            `${at} sheet: no sideways scroll`,
            sheet.bodyScroll <= sheet.bodyClient,
            `${sheet.bodyScroll} > ${sheet.bodyClient}`,
          );
          check(`${at} sheet: three rows`, sheet.rows.length === 3, String(sheet.rows.length));
          sheet.rows.forEach(
            /** @param {{row:DOMRect,name:DOMRect,text:DOMRect,pill:DOMRect,thumb:DOMRect,result:DOMRect,nameLine:number,clipped:boolean}} r
             * @param {number} i */ (r, i) => {
              const n = `${at} sheet row ${i + 1}`;
              check(
                `${n}: the title takes one or two lines of a real column`,
                r.name.bottom - r.name.top <= r.nameLine * 2 + 2 &&
                  r.text.right - r.text.left >= 200 &&
                  !r.clipped,
                JSON.stringify([r.name, r.text]),
              );
              check(
                `${n}: the Sold pill covers no words`,
                apart(r.pill, r.text) && apart(r.pill, r.thumb),
                JSON.stringify([r.pill, r.text]),
              );
              check(
                `${n}: the amount ends inside the row`,
                r.result.right <= r.row.right + 0.5 &&
                  r.result.left >= r.text.left - 0.5 &&
                  apart(r.result, r.text),
                JSON.stringify([r.result, r.row]),
              );
            },
          );
          if (SHOTS) await tab.shot(join(SHOTS, `sold-history-${at}.png`));
        }
      }
      await tab.close();
    }
  }
} finally {
  await chromium.stop();
}
console.log(results.failed ? `${results.failed} check(s) failed` : "all checks passed");
process.exit(results.failed ? 1 : 0);
