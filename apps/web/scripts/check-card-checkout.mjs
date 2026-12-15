// The Card's screen with a token checkout in its address (fixtures only): its choices as Ailton's pick C lays them out
// (Sell for the token in gold with its amount, Sell for USDC under it, Keep as words), devnet's rehearsed Sell for the
// token, and the sold screens at 360x640, 390x844 and 1440x900. `ui-baseline` holds the two phone sizes as pictures;
// this checks all three by layout.
// BASE_URL=http://localhost:<port> [SHOT_DIR=<folder>] node scripts/check-card-checkout.mjs
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { openTab, STORIES_SEEN, startChromium } from "./cdp.mjs";

const base = process.env.BASE_URL ?? "http://localhost:3111";
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });

const CHOICES = ["Sell for BONK", "Sell for $31.00", "Keep"];
const SIZES = [
  [360, 640],
  [390, 844],
  [1440, 900],
];

/** Each choice's box and look, and whether it is a gold (primary) button. */
const choicesIn = (labels) => `(() => {
  const all = [...document.querySelectorAll(".owned-sale button")];
  return ${JSON.stringify(labels)}.map((label) => {
    const b = all.find((x) => (x.querySelector(".sale-row-label") ?? x).textContent.trim() === label);
    if (!b) return { label, missing: true };
    const r = b.getBoundingClientRect();
    const s = getComputedStyle(b);
    return {
      label,
      top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height,
      background: s.backgroundColor + s.backgroundImage, color: s.color, font: s.fontSize + s.fontWeight,
      gold: b.classList.contains("primary"),
      disabled: b.disabled,
    };
  });
})()`;

const browser = await startChromium({ name: "card-checkout" });
let failed = 0;
const check = (ok, what) => {
  console.log(ok ? "PASS" : "FAIL", what);
  if (!ok) failed++;
};
try {
  const tab = await openTab(browser.cdpUrl, "about:blank");
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });
  for (const [width, height] of SIZES) {
    await tab.send("Emulation.setDeviceMetricsOverride", { width, height, mobile: width < 500, deviceScaleFactor: 1 });
    const open = async (name, ready) => {
      await tab.send("Page.navigate", { url: `${base}/dev/screens/${name}` });
      assert.ok(await tab.waitFor(`Boolean(${ready})`, 60_000), `${name} never drew ${ready}`);
      await new Promise((r) => setTimeout(r, 400));
      if (shots) {
        const { data } = await tab.send("Page.captureScreenshot", { format: "png" });
        writeFileSync(`${shots}/${name}-${width}x${height}.png`, Buffer.from(data, "base64"));
      }
    };
    const at = `${width}x${height}`;
    const noSideScroll = async (name) =>
      check(await tab.js("document.documentElement.scrollWidth <= innerWidth"), `${at} ${name} no sideways scroll`);

    await open("card-checkout-choose", "document.querySelector('.owned-sale button')");
    const three = await tab.js(choicesIn(CHOICES));
    check(
      three[0].gold && !three[1].gold && !three[2].gold,
      `${at} choose: Sell for the token is the one gold choice`,
    );
    check(
      three[0].bottom <= three[1].top && three[1].bottom <= three[2].top,
      `${at} choose: Sell for the token, then Sell for USDC, then Keep`,
    );
    check(
      Math.abs(three[0].left - three[1].left) < 1 && Math.abs(three[0].right - three[1].right) < 1,
      `${at} choose: the two sales are rows of one width`,
    );
    // The choices stand in the page (C), not in a pinned bar: above the tab bar, the gold one at every size and all
    // three from 390x844 up; a 360x640 phone scrolls once to Sell for USDC and Keep.
    const floor = await tab.js(
      `innerHeight - ((() => { const t = document.querySelector("nav.tabbar"); return t && getComputedStyle(t).display !== "none" ? t.getBoundingClientRect().height : 0; })())`,
    );
    const shown = (b) => b.top >= 0 && b.bottom <= floor;
    check(
      height < 700 ? shown(three[0]) : three.every(shown),
      `${at} choose: ${height < 700 ? "the gold choice is" : "every choice is"} above the tab bar without scrolling`,
    );
    check(
      await tab.js(
        `document.querySelector(".owned-checkout-note")?.textContent === "Approve in your wallet. If the swap fails, you keep the USDC." && !document.body.innerText.includes("Selling is final")`,
      ),
      `${at} choose: what a swap means stands under the choices, with no word that selling is final`,
    );
    await noSideScroll("choose");

    check(
      (await tab.js(`document.querySelector(".owned-sale .sale-row.primary")?.innerText.replace(/\\s+/g, " ").trim()`)) ===
        "Sell for BONK about 1,634,123 BONK",
      `${at} choose: the gold Sell for BONK carries its amount`,
    );

    await open("card-checkout-choose-devnet", "document.querySelector('.owned-sale button')");
    check(
      (await tab.js(`document.querySelector(".owned-sale .sale-row.primary")?.innerText.replace(/\\s+/g, " ").trim()`)) ===
        "Sell for BONK about 1,634,123 BONK",
      `${at} devnet: the gold Sell for BONK has the same label`,
    );
    await noSideScroll("devnet");

    await open("card-checkout-choose-no-route", "document.querySelector('.owned-sale button')");
    const noRoute = await tab.js(choicesIn(CHOICES));
    check(
      noRoute[0].missing && !noRoute[1].missing && !noRoute[1].gold && !noRoute[2].missing,
      `${at} no route: Sell for USDC and Keep, neither gold, no token sale`,
    );

    await open("card-checkout-choose-usdc", "document.querySelector('.owned-sale button')");
    const two = await tab.js(choicesIn(CHOICES));
    check(two[0].missing && !two[1].missing && !two[2].missing, `${at} USDC checkout: Sell and Keep, no swap`);
    check(two[1].gold, `${at} USDC checkout: Sell for USDC is the gold choice`);

    await open("card-checkout-selling", "document.querySelector('.owned-sale button')");
    check(
      await tab.js(
        `[...document.querySelectorAll(".owned-sale .btn")].every((b) => b.disabled || b.getAttribute("aria-busy") === "true") && document.body.innerText.includes("Selling your Card")`,
      ),
      `${at} selling: nothing else can be pressed while the sale is checked`,
    );

    for (const [name, words] of [
      ["card-checkout-sold-quote", ["You swap", "You get about", "At least", "Price impact", "Quote valid", "Keep USDC"]],
      ["card-checkout-sold-no-quote", ["The quote expired. Your USDC is still in your wallet.", "Get a quote into BONK", "Keep USDC"]],
      ["card-checkout-sold-short", ["less than the 1,800,000", "At least", "Swap into BONK", "Keep USDC"]],
      ["card-checkout-sold-not-landed", ["The swap did not go through. Your USDC is still in your wallet.", "Get a quote into BONK"]],
      ["card-checkout-sold-devnet", ["Received", "1,634,123", "From 31.00 USDC", "Rip another Pack"]],
      ["card-checkout-done", ["Received", "1,633,987", "From 31.00 USDC", "Rip another Pack"]],
    ]) {
      await open(name, "document.querySelector('.sold-sale')");
      const text = await tab.js(`document.querySelector(".sold-page").innerText`);
      check(
        words.every((w) => text.includes(w)),
        `${at} ${name}: the sold screen shows ${words.join(", ")}`,
      );
      check(
        await tab.js(
          `(() => { const b = [...document.querySelectorAll(".sold-swap button,.sold-next")].at(-1).getBoundingClientRect(); return b.bottom <= innerHeight && b.top >= 0; })()`,
        ),
        `${at} ${name}: the last action is on screen`,
      );
    }

    await open("card-checkout-kept", "document.querySelector('.owned-sale button')");
    const kept = await tab.js(choicesIn(CHOICES));
    check(kept[0].missing && kept[2].missing && !kept[1].missing, `${at} kept: the Card's own Sell, no checkout choices`);
    check(
      await tab.js(
        `Boolean(document.querySelector('a.owned-origin[href^="/tokens/"]')) && document.querySelector(".owned-origin-name").innerText === "Bonk Packs" && document.body.innerText.includes("Worth about 1,634,123") && Boolean(document.querySelector('.owned-worth img.token-icon[alt="BONK"]'))`,
      ),
      `${at} kept: the Card links back to Bonk Packs and says its worth with BONK's icon`,
    );
  }
} finally {
  browser.stop();
}
if (failed) {
  console.log(`${failed} failed`);
  process.exit(1);
}
