// Read-only browser check. Pick a public mainnet address with some SOL and less USDC than the amount.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openTab, startChromium } from "./cdp.mjs";

const { BASE_URL = "http://localhost:3000", WALLET, DUE = "20.20", CURRENCY = "usd", SHOT_DIR } = process.env;
if (!WALLET) throw new Error("Set WALLET to the public address to check.");
if (SHOT_DIR) mkdirSync(SHOT_DIR, { recursive: true });
const browser = await startChromium({ name: "kasor-check-wallet" });
try {
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const tab = await openTab(browser.cdpUrl, "about:blank");
    const shot = async (state) => {
      if (SHOT_DIR) await tab.shot(join(SHOT_DIR, `${state}-${width}x${height}.png`));
    };
    await tab.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 720 });
    await tab.send("Page.navigate", { url: new URL("/check-wallet", BASE_URL).href });
    assert(await tab.waitFor('!!document.querySelector("#preview-wallet")'));
    await tab.js("document.fonts.ready.then(() => true)");
    // A click that opens the wallet dialog also proves hydration before typing; its Close button shuts it again.
    assert(await tab.waitFor(`Boolean(document.querySelector("dialog[open] .preview-wallets")) || (${tab.button("Connect wallet")}?.click(), false)`));
    await tab.js('document.querySelector("dialog[open] .dialog-x").click()');
    assert(await tab.waitFor('!document.querySelector("dialog[open]")'));
    await shot("start");
    await tab.js('document.querySelector("#preview-wallet").focus()');
    await tab.send("Input.insertText", { text: WALLET });
    await tab.js(`${tab.button("Custom")}.click()`);
    assert(await tab.waitFor('!!document.querySelector("input[inputmode=decimal]")'));
    await tab.js('document.querySelector("input[inputmode=decimal]").focus()');
    await tab.send("Input.insertText", { text: DUE });
    // The currency list opens in a dialog; the row with the asked code chooses it and closes the dialog.
    await tab.js('document.querySelector(".currency-field").click()');
    const row = `[...document.querySelectorAll("dialog[open] .currency-row")].find((r) => r.querySelector(".currency-code")?.textContent === ${JSON.stringify(CURRENCY.toUpperCase())})`;
    assert(await tab.waitFor(`Boolean(${row})`), `no ${CURRENCY} in the currency list`);
    await tab.js(`${row}.click()`);
    assert(await tab.waitFor('!document.querySelector("dialog[open]")'));
    assert(await tab.js(`document.querySelector(".currency-field .currency-code").textContent === ${JSON.stringify(CURRENCY.toUpperCase())}`));
    await tab.js(`${tab.button("Check wallet")}.click()`);
    assert(await tab.waitFor('!!document.querySelector(".preview-results, [role=alert]")', 90000));
    const sol = '[...document.querySelectorAll(".preview-results li")].find(el => el.querySelector("strong")?.textContent === "SOL")';
    assert(await tab.js(`Boolean(${sol}?.querySelector("button"))`), (await tab.read()).text);
    await shot("verdicts");
    await tab.js(`${sol}.querySelector("button").click()`);
    assert(await tab.waitFor('!!document.querySelector(".preview-quote, [role=alert]")', 30000));
    assert(await tab.js('Boolean(document.querySelector(".preview-quote"))'), (await tab.read()).text);
    await tab.js(`${sol}.scrollIntoView({block:"center",behavior:"instant"})`);
    assert(await tab.js('!!document.querySelector(".preview-quote small")'), "missing cost in the selected currency");
    await shot("quote");
    console.log("PASS", `${width}x${height}`, await tab.js('document.querySelector(".preview-results h2").textContent'), await tab.js('document.querySelector(".preview-quote").innerText.replace(/\\n/g," ")'));
    await tab.close();
  }
} finally { browser.stop(); }
