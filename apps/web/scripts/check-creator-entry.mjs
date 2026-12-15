import assert from "node:assert/strict";
import { join } from "node:path";
import { openTab, STORIES_SEEN, startChromium } from "./cdp.mjs";

const base = process.env.BASE_URL ?? "http://localhost:3111";
const browser = await startChromium({ name: "creator-entry" });
try {
  const tab = await openTab(browser.cdpUrl, "about:blank");
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
    [360, 640],
  ]) {
    await tab.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      mobile: width < 500,
      deviceScaleFactor: 1,
    });
    for (const [state, label] of Object.entries({
      "creator-no-wallet": "Connect wallet",
      "creator-tokens": "Moonfrog",
      "creator-loading": "Loading tokens",
      "creator-empty": "This wallet hasn't created a token",
      "creator-denied": "This wallet doesn't own this token.",
      "creator-failed": "Couldn’t load tokens",
      looking: "Looking up this mint",
      unknown: "No token found",
      unavailable: "Token details are unavailable",
      invalid: "Paste one Solana",
      found: "Wrapped SOL",
      "found-no-logo": "Bonk",
    })) {
      const path = state.startsWith("creator-") ? "/dev/screens/" + state : "/dev/creator-entry/" + state;
      await tab.send("Page.navigate", { url: base + path });
      assert(
        await tab.waitFor(
          `location.pathname===${JSON.stringify(path)}&&document.fonts.status==="loaded"&&document.body.innerText.includes(${JSON.stringify(label)})`,
          60000,
        ),
        state,
      );
      if (process.env.SHOT_DIR) await tab.shot(join(process.env.SHOT_DIR, state + "-" + width + ".png"));
      if (state === "creator-no-wallet") {
        assert(
          await tab.js(
            '!document.querySelector(".creator-entry,.studio-grid")&&!!document.querySelector(".creator-connect")',
          ),
        );
        continue;
      }
      assert(
        await tab.js(
          'document.querySelector(".creator-entry h1").textContent==="Design your token’s page"&&document.querySelector(".mint-line button[type=submit]").textContent==="Design page"&&!/Verify access|My Token Packs|Show my pages|DNS/.test(document.body.innerText)&&document.documentElement.scrollWidth<=innerWidth',
        ),
        state,
      );
      assert(await tab.js('document.querySelector(".creator-entry h1 + .creator-intro")?.innerText==="Give your community its own Pack page. Holders rip trading card Packs and can sell their Cards for your token."'));
      if (state === "creator-denied") {
        assert(
          await tab.js(
            'document.querySelector(".mint-line button[type=submit]").disabled&&!document.querySelector(".studio-grid")&&!document.body.innerText.includes("Preview only")',
          ),
        );
      }
      if (state === "creator-tokens") {
        assert.deepEqual(
          await tab.js('[...document.querySelectorAll(".creator-list strong")].map(el=>el.textContent)'),
          ["Bonk", "Moonfrog", "Solana"],
        );
        assert(
          await tab.js(
            `document.querySelectorAll(".creator-entry input").length===1&&document.querySelector("[name=mint]").placeholder==="Search or paste a mint or link"&&document.querySelector(".creator-list button").getAttribute("aria-pressed")==="true"&&document.querySelector(".creator-stage .pack-face img").src.endsWith("pokemon-25.webp")&&!document.body.innerText.includes("wallet signature")`,
          ),
        );
        assert(
          await tab.js(
            `(()=>{const list=document.querySelector(".creator-list"),credit=document.querySelector(".creator-holdings .tk-credit"),row=list.querySelector("button");return Math.abs(list.getBoundingClientRect().left-credit.getBoundingClientRect().left)<2&&getComputedStyle(row.querySelector("b")).color===getComputedStyle(row.querySelector("strong")).color&&getComputedStyle(row).borderColor!==getComputedStyle(row.nextElementSibling).borderColor})()`,
          ),
        );

        assert(
          await tab.js(
            `(()=>{const stage=document.querySelector(".creator-stage"),field=document.querySelector("[name=mint]").getBoundingClientRect(),box=stage.getBoundingClientRect();return stage.dataset.mint.startsWith("DezX")&&!!stage.querySelector(".pack-face")&&!!document.querySelector(".creator-holdings .tk-credit")&&(innerWidth>900?box.left>=field.right:box.bottom<=field.top)})()`,
          ),
        );
        for (const [i, result] of [
          [1, "You can publish"],
          [0, "You can publish"],
        ]) {
          await tab.js(`document.querySelectorAll(".creator-list button")[${i}].click()`);
          assert(
            await tab.waitFor(
              `document.querySelector(".creator-list [aria-pressed=true]")?.innerText.includes("${result}")&&document.querySelector(".creator-stage").dataset.mint===document.querySelector("[name=mint]").value&&document.querySelector(".creator-stage").innerHTML.includes("${i === 1 ? "square.png" : "round.png"}")`,
            ),
          );
        }
      }
    }
    for (const state of ["your-pages", "your-pages-empty"]) {
      await tab.send("Page.navigate", { url: base + "/dev/screens/" + state });
      const count = state === "your-pages" ? 2 : 0;
      assert(
        await tab.waitFor(
          `location.pathname.endsWith("/${state}")&&!!document.querySelector(".my-pages")&&document.querySelectorAll(".my-pages li").length===${count}`,
        ),
      );
      assert.equal(
        await tab.js(`document.querySelector('.header-nav a[href="/token-pack/pages"]')?.textContent.trim()==="Your tokens"`),
        !!count,
      );
      assert(await tab.js('document.querySelectorAll(".tabbar-item").length===2'));
      assert(
        await tab.js(
          'document.querySelector(".my-pages h1").textContent==="Your tokens"&&document.querySelector(".page-options").textContent.trim()==="Set up a token"&&!/Load my tokens|\\bpages?\\b/i.test(document.querySelector(".my-pages").innerText)',
        ),
      );
      if (count) {
        assert(
          await tab.js(
            'document.querySelectorAll(".page-stats").length===2&&document.querySelector(".page-stats").textContent.includes("128 visits · 9 buyers · 14 Packs · $350.00 volume")&&!document.body.innerText.includes("Old title")',
          ),
        );
        assert(
          await tab.js(
            `document.querySelector('.my-pages a[href^="https://kasor.app/?token="]')?.textContent==='kasor.app/?token=DezX…B263'`,
          ),
        );
        assert(await tab.js('document.querySelectorAll(".page-actions button").length===4'));
      }
      await tab.js('document.querySelector(".account-menu button").click()');
      assert(await tab.waitFor(`document.querySelector('.account-menu a[href="/token-pack/pages"]')?.textContent.trim()==="Your tokens"`));
    }
    console.log(width, "PASS entry states, stage placement and access on selection");
  }
  await tab.close();
} finally {
  browser.stop();
}
