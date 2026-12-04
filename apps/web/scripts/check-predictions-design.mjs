// The Predictions screens share one market design and the bet sheet fits a phone with its browser bars showing.
//   BASE_URL=http://localhost:3154 [SHOT_DIR=<folder>] node scripts/check-predictions-design.mjs
// On the fixture screens it checks, at 390x844 with Brave's bars showing (390x658 of page, measured on a phone) and
// at 360x640:
// the bet sheet's Place bet button is fully on screen, with the wallet and with a Card paying; the lead market card's
// closing time sits under its title; the trade ticket's Predictions tab lists markets with the Predictions screen's
// market cards and shows a chosen market with that screen's head and rules; Your positions sits beside Markets under
// the Predictions title and draws market cards; Pack Split's pay picker puts the wallet in the Cards' row.
// It saves each screen at 390 and 1440 wide when SHOT_DIR is given.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openTab, STORIES_SEEN, sleep, startChromium } from "./cdp.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:3154";
const SHOTS = process.env.SHOT_DIR;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const PHONE_WITH_BARS = { width: 390, height: 658 };
const SIZES = [
  { name: "360", width: 360, height: 640, mobile: true },
  { name: "390", width: 390, height: 844, mobile: true },
  { name: "1440", width: 1440, height: 900, mobile: false },
];

let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};

const chromium = await startChromium({ name: "predictions-design" });
const tab = await openTab(chromium.cdpUrl, "about:blank");
await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });

async function open(path, size, ready) {
  await tab.send("Emulation.setDeviceMetricsOverride", {
    width: size.width,
    height: size.height,
    deviceScaleFactor: 2,
    mobile: size.mobile,
  });
  await tab.send("Page.navigate", { url: `${BASE}${path}` });
  const ok = await tab.waitFor(`!!(${ready})`, 60_000);
  await sleep(700);
  return ok;
}
const shot = async (file) => SHOTS && tab.shot(join(SHOTS, file));

for (const size of SIZES) {
  for (const [screen, ready] of [
    ["direct-bets", "document.querySelector('.mk.lead .mk-meta')"],
    ["pm-markets", "document.querySelector('.pm-markets-list .mk.lead')"],
    ["pm-ticket", "document.querySelector('.pm-markets .ms-head')"],
    ["market", "document.querySelector('.ms-head')"],
    ["positions", "document.querySelector('.pos-card')"],
    ["positions-none", "document.querySelector('.mk-empty-art')?.complete"],
    ["bet-position", "document.querySelector('.pm-position .pos-card .pos-bar')"],
    ["split-choose-reading", "document.querySelector('.split-pay-sk')"],
  ]) {
    check(`${screen} at ${size.name} draws`, await open(`/dev/screens/${screen}`, size, ready));
    if (size.name === "1440" && (screen === "direct-bets" || screen === "positions")) {
      const lead = await tab.js(`(() => {
        const card = document.querySelector(".mk.lead"), list = card?.closest(".pb-list");
        return card && list ? Math.round((card.getBoundingClientRect().width / list.getBoundingClientRect().width) * 100) : 100;
      })()`);
      check(`${screen} at 1440: the lead card takes one column, not the full width`, lead <= 55, `${lead}% of the list`);
    }
    if (["pm-markets", "direct-bets", "positions", "market"].includes(screen)) {
      const cardSelector = screen === "market" ? ".ms-more .mk" : ".mk";
      const cards = await tab.js(`[...document.querySelectorAll("${cardSelector}")].map((c) => {
        const box = (sel) => c.querySelector(sel)?.getBoundingClientRect();
        const title = box(".mk-title"), pic = box(".mk-pic");
        const overlap = !!title && !!pic && pic.width > 0 && pic.left < title.right - 1 && pic.right > title.left + 1 && pic.top < title.bottom - 1 && pic.bottom > title.top + 1;
        return { width: Math.round(title?.width ?? 0), overlap };
      })`);
      check(
        `${screen} at ${size.name}: every card's title has room and no picture lies over it`,
        cards.length > 0 && cards.every((c) => c.width >= 120 && !c.overlap),
        cards.map((c) => `${c.width}${c.overlap ? " over" : ""}`).join(", "),
      );
    }
    if (screen === "direct-bets" || screen === "pm-markets") {
      const box = await tab.js(`(() => {
        const lead = document.querySelector(".mk.lead");
        const at = (sel) => lead.querySelector(sel).getBoundingClientRect();
        return { title: at(".mk-title").bottom, meta: at(".mk-meta").top, chance: at(".mk-chance").top };
      })()`);
      check(
        `${screen} at ${size.name}: the lead card's closing time is under its title, above its chance`,
        box.meta >= box.title - 1 && box.meta < box.chance,
        `title ends ${Math.round(box.title)}, time ${Math.round(box.meta)}, chance ${Math.round(box.chance)}`,
      );
    }
    await shot(`${screen}-${size.name}.png`);
  }
}

for (const size of SIZES) {
  check(
    `split-choose-pay at ${size.name} draws`,
    await open("/dev/screens/split-choose-pay", size, "document.querySelector('.split-pay-card')"),
  );
  const row = await tab.js(`(() => {
    const tops = [...document.querySelectorAll(".split-pay-wallet, .split-pay-card")].map((b) => Math.round(b.getBoundingClientRect().top));
    return { tops, wallet: !!document.querySelector(".split-pay-cards > .split-pay-wallet:first-child") };
  })()`);
  check(
    `split-choose-pay at ${size.name}: the wallet is the first tile in the Cards' row, as in the bet sheet`,
    row.wallet && row.tops.length >= 2 && row.tops.every((t) => t === row.tops[0]),
    `tops ${row.tops.join(", ")}`,
  );
  await shot(`split-choose-pay-${size.name}.png`);
  check(
    `positions at ${size.name}: Markets and Your positions switch under the title`,
    await open("/dev/screens/positions", size, "document.querySelector('.predictions-views .seg-c.on')") &&
      (await tab.js("document.querySelector('.predictions-views .seg-c.on').textContent.startsWith('Positions')")),
  );
}

const PHONES = [
  { ...PHONE_WITH_BARS, mobile: true, name: "390x658" },
  { width: 360, height: 640, mobile: true, name: "360x640" },
];
for (const phone of PHONES) {
  for (const screen of ["market-sheet", "market-sheet-card", "market-sheet-wallet", "market-sheet-reading"]) {
    check(
      `${screen} at ${phone.name} draws`,
      await open(`/dev/screens/${screen}`, phone, "document.querySelector('dialog[open] .bs-place')"),
    );
    await sleep(600);
    const fit = await tab.js(`(() => {
      const b = document.querySelector("dialog[open] .bs-place").getBoundingClientRect();
      const body = document.querySelector("dialog[open] .dialog-body");
      const line = document.querySelector("dialog[open] .bs-balance");
      const top = document.querySelector("dialog[open] .bs-top").getBoundingClientRect();
      return {
        top: b.top,
        bottom: b.bottom,
        h: innerHeight,
        scrolls: body.scrollHeight > body.clientHeight + 1 ? body.scrollHeight - body.clientHeight : 0,
        clipped: !!line && (line.scrollWidth > line.clientWidth + 1 || line.getBoundingClientRect().right > top.right + 1),
      };
    })()`);
    check(
      `${screen}: Place bet is fully on a ${phone.name} screen, nothing to scroll or cut`,
      fit.bottom <= fit.h && fit.top >= 0 && !fit.scrolls && !fit.clipped,
      `button ${Math.round(fit.top)}-${Math.round(fit.bottom)} of ${fit.h}${fit.scrolls ? `, sheet scrolls ${fit.scrolls}px` : ""}${fit.clipped ? ", side line cut" : ""}`,
    );
    await shot(`${screen}-${phone.name}.png`);
  }
}

await tab.close();
await chromium.stop();
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
