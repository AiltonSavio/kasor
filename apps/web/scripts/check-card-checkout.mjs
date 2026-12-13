// The Card's screen with a token checkout in its address (fixtures only): the gold Sell for the token, the quiet Keep
// and Sell for USDC, and the swap sheet at
// 360x640, 390x844 and 1440x900. `ui-baseline` holds the two phone sizes as pictures; this checks all three by layout.
// BASE_URL=http://localhost:<port> [SHOT_DIR=<folder>] node scripts/check-card-checkout.mjs
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { openTab, STORIES_SEEN, startChromium } from "./cdp.mjs";

const base = process.env.BASE_URL ?? "http://localhost:3111";
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });

const QUIET = ["Keep", "Sell for $31"];
/** The pinned bar's gold buttons: their words, and whether they fit the window. */
const goldIn = `[...document.querySelectorAll(".action-bar .btn.primary")].map((b) => {
  const r = b.getBoundingClientRect();
  return { text: b.innerText.replace(/\\s+/g, " ").trim(), top: r.top, bottom: r.bottom, disabled: b.disabled };
})`;
const SIZES = [
  [360, 640],
  [390, 844],
  [1440, 900],
];

/** Each choice's box and look, and whether it is a gold (primary) button. */
const choicesIn = (labels) => `(() => {
  const all = [...document.querySelectorAll(".action-bar button")];
  return ${JSON.stringify(labels)}.map((label) => {
    const b = all.find((x) => x.textContent.trim() === label);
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

    await open("card-checkout-choose", "document.querySelector('.action-bar')");
    const gold = await tab.js(goldIn);
    check(
      gold.length === 1 && gold[0].text === "Sell for BONK About 1,634,000 BONK" && !gold[0].disabled,
      `${at} choose: the one gold action is Sell for BONK with its amount (${JSON.stringify(gold.map((g) => g.text))})`,
    );
    const quiet = await tab.js(choicesIn(QUIET));
    check(
      quiet.every((b) => !b.missing && !b.disabled && !b.gold) &&
        new Set(quiet.map((b) => `${b.background}|${b.color}|${b.font}|${b.height}`)).size === 1,
      `${at} choose: Keep and Sell for $31 are offered, quiet and alike`,
    );
    check(
      [...quiet, ...gold].every((b) => b.top >= 0 && b.bottom <= height),
      `${at} choose: every choice is on screen without scrolling`,
    );
    check(
      await tab.js(
        `document.querySelector(".owned-checkout-note")?.textContent === "Selling is final. Your wallet asks twice: the sale, then the swap. If the swap fails, you keep the USDC."`,
      ),
      `${at} choose: what a sale means stands under the choices`,
    );
    await noSideScroll("choose");

    await open("card-checkout-choose-devnet", "document.querySelector('.action-bar')");
    const devnet = await tab.js(goldIn);
    check(
      devnet.length === 1 && devnet[0].text === "Sell for BONK About 1,634,000 BONK, simulated",
      `${at} devnet: the gold Sell for BONK is marked simulated`,
    );
    await noSideScroll("devnet");

    for (const name of ["card-checkout-choose-usdc", "card-checkout-choose-no-route"]) {
      await open(name, "document.querySelector('.action-bar')");
      const choices = await tab.js(choicesIn(QUIET));
      check(
        choices.every((b) => !b.missing && !b.gold) &&
          !(await tab.js(`document.querySelector(".action-bar").innerText.includes("Sell for BONK")`)),
        `${at} ${name}: Keep and Sell for $31, neither gold, no token sale`,
      );
    }

    await open("card-checkout-selling", "document.querySelector('.action-bar')");
    check(
      await tab.js(
        `[...document.querySelectorAll(".action-bar button")].every((b) => b.disabled || b.getAttribute("aria-busy") === "true") && document.body.innerText.includes("Selling your Card")`,
      ),
      `${at} selling: nothing else can be pressed while the sale is checked`,
    );

    for (const [name, words] of [
      ["card-checkout-sold-quote", ["You swap", "You get about", "At least", "Price impact", "Quote valid", "Keep USDC"]],
      ["card-checkout-sold-no-quote", ["The quote expired. Your USDC is still in your wallet.", "Get a quote into BONK", "Keep USDC"]],
      ["card-checkout-sold-short", ["less than the 1,800,000 BONK shown", "At least", "Swap into BONK", "Keep USDC"]],
      ["card-checkout-sold-not-landed", ["The swap did not go through. Your USDC is still in your wallet.", "Get a quote into BONK"]],
      ["card-checkout-sold-devnet", ["About 1,634,000 BONK", "Simulated at CoinGecko's price", "no BONK was delivered", "Done"]],
      ["card-checkout-done", ["Pack paid", "Card sold", "Swapped", "Done"]],
    ]) {
      await open(name, "document.querySelector('dialog[open]')");
      const text = await tab.js(`document.querySelector("dialog[open]").innerText`);
      check(
        words.every((w) => text.includes(w)),
        `${at} ${name}: the sheet shows ${words.join(", ")}`,
      );
      check(
        await tab.js(
          `(() => { const b = [...document.querySelectorAll("dialog[open] button")].at(-1).getBoundingClientRect(); return b.bottom <= innerHeight && b.top >= 0; })()`,
        ),
        `${at} ${name}: the sheet's last button is on screen`,
      );
    }

    await open("card-checkout-kept", "document.querySelector('.action-bar')");
    const kept = await tab.js(choicesIn(QUIET));
    check(kept[0].missing && !kept[1].missing, `${at} kept: the Card's own Sell, no checkout choices`);
  }
} finally {
  browser.stop();
}
if (failed) {
  console.log(`${failed} failed`);
  process.exit(1);
}
