// @ts-check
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
    if (width !== 360) await compareScale(tab, width);
    if (process.env.MEASURE_ONLY) continue;
    for (const [state, label] of Object.entries({
      "creator-no-wallet": "Connect the wallet that created your token.",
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
      const path = state.startsWith("creator-") ? `/dev/screens/${state}` : `/dev/creator-entry/${state}`;
      await tab.send("Page.navigate", { url: base + path });
      assert(
        await tab.waitFor(
          `location.pathname===${JSON.stringify(path)}&&document.fonts.status==="loaded"&&document.body.innerText.includes(${JSON.stringify(label)})`,
          60000,
        ),
        state,
      );
      if (process.env.SHOT_DIR) await tab.shot(join(process.env.SHOT_DIR, `${state}-${width}.png`));
      if (state === "creator-no-wallet") {
        assert(
          await tab.js(
            '!!document.querySelector(".site-header") && !!document.querySelector(".site-foot") && !!document.querySelector(".creator-stage .pack-face") && !document.querySelector(".mint-line,.studio-grid,dialog[open]")',
          ),
        );
        await tab.send("Emulation.setTouchEmulationEnabled", { enabled: true });
        await tab.tap('document.querySelector(".creator-side button.primary")');
        await tab.send("Emulation.setTouchEmulationEnabled", { enabled: false });
        assert(await tab.waitFor('!!document.querySelector("dialog[open]")', 5000), "wallet dialog on tap");
        continue;
      }
      assert(
        await tab.js(
          'document.querySelector(".creator-entry h1").textContent==="Design your token’s page"&&document.querySelector(".mint-line button[type=submit]").textContent==="Design page"&&!/Verify access|My Token Packs|Show my pages|DNS/.test(document.body.innerText)&&document.documentElement.scrollWidth<=innerWidth',
        ),
        state,
      );
      assert(
        await tab.js(
          'document.querySelector(".creator-entry h1 + .creator-intro")?.innerText==="Give your community its own Pack page. Holders rip trading card Packs and can sell their Cards for your token."',
        ),
      );
      assert(await tab.js('document.querySelector("[name=mint]").getBoundingClientRect().height>=44'), state);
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
            `document.querySelectorAll(".creator-entry input").length===1&&document.querySelector("[name=mint]").placeholder==="Search or paste a mint or link"&&document.querySelector(".creator-list button").getAttribute("aria-pressed")==="false"&&document.querySelector(".creator-stage .pack-face img").src.endsWith("mixed-5000.webp")&&document.querySelector(".creator-stage").textContent.includes("KASOR")&&!document.body.innerText.includes("wallet signature")`,
          ),
        );
        assert(
          await tab.js(
            `(()=>{const list=document.querySelector(".creator-list"),credit=document.querySelector(".creator-holdings .tk-credit"),row=list.querySelector("button");return Math.abs(list.getBoundingClientRect().left-credit.getBoundingClientRect().left)<2&&getComputedStyle(row.querySelector("b")).color===getComputedStyle(row.querySelector("strong")).color})()`,
          ),
        );

        assert(
          await tab.js(
            `(()=>{const stage=document.querySelector(".creator-stage"),field=document.querySelector("[name=mint]").getBoundingClientRect(),box=stage.getBoundingClientRect();return !stage.dataset.mint&&!!stage.querySelector(".pack-face")&&!!document.querySelector(".creator-holdings .tk-credit")&&(innerWidth>900?box.left>=field.right:box.bottom<=field.top)})()`,
          ),
        );
        for (const [i, result] of [
          [1, "You can publish"],
          [0, "You can publish"],
        ]) {
          await tab.js(`document.querySelectorAll(".creator-list button")[${i}].click()`);
          assert(
            await tab.waitFor(
              `document.querySelector(".creator-list [aria-pressed=true]")?.innerText.includes("${result}")&&document.querySelector(".creator-stage .pack-face img").src.endsWith("pokemon-25.webp")&&getComputedStyle(document.querySelector(".creator-list [aria-pressed=true]")).borderColor!==getComputedStyle(document.querySelector(".creator-list [aria-pressed=false]")).borderColor&&document.querySelector(".creator-stage").dataset.mint===document.querySelector("[name=mint]").value&&document.querySelector(".creator-stage").innerHTML.includes("${i === 1 ? "square.png" : "round.png"}")`,
            ),
          );
        }
      }
    }
    for (const state of [
      "your-pages",
      "your-pages-one",
      "your-pages-drafts",
      "your-pages-empty",
      "your-pages-declined",
    ]) {
      await tab.send("Page.navigate", { url: `${base}/dev/screens/${state}` });
      const count = state === "your-pages-empty" || state === "your-pages-declined" ? 0 : 1;
      assert(
        await tab.waitFor(
          `location.pathname.endsWith("/${state}")&&!!document.querySelector(".my-pages")&&document.querySelectorAll(".my-pages li").length===${count}`,
        ),
      );
      assert(
        await tab.js(
          `document.querySelector('.header-nav a[href="/token-pack/pages"]')?.textContent.trim()==="Your communities"`,
        ),
        `${state}: the header names Your communities`,
      );
      assert(await tab.js('document.querySelectorAll(".tabbar-item").length===4'), `${state}: four tabs`);
      assert(
        await tab.js(
          'document.querySelector(".my-pages h1").textContent==="Your communities"&&document.querySelector(".my-pages a[href*=preview]").textContent.endsWith("Set up a token community")&&!/Load my tokens|\\bpages?\\b/i.test(document.querySelector(".my-pages").innerText)',
        ),
      );
      if (width < 500) {
        assert(
          await tab.js(`[...document.querySelectorAll(".page-options,.page-actions button,.token-card-head a")].every(el=>{
          const box=el.getBoundingClientRect();
          return box.width>=44 && box.height>=44;
        })`),
          state,
        );
      }
      if (state === "your-pages-declined") {
        assert(
          await tab.js(`document.querySelector(".draft-signin")?.innerText.includes("Couldn't show your drafts.") &&
          document.querySelector(".draft-signin button.text")?.textContent==="Try again" &&
          !document.querySelector(".my-pages button.primary,.draft-note,.draft-skeleton")`),
        );
      }
      if (count) {
        assert.deepEqual(
          await tab.js('[...document.querySelectorAll(".page-stats dd")].map(n=>n.textContent)'),
          state === "your-pages-drafts" ? [] : ["128", "9", "14", "$350.00", "$3.50"],
        );
        assert(
          await tab.js(
            'document.querySelector(".tokens-title .page-options").textContent.startsWith("+")&&!document.body.innerText.includes("Old title")',
          ),
        );
        assert(
          await tab.waitFor(
            `document.querySelectorAll(".token-card .token-pouch .pack-face").length===${count}`,
          ),
        );
        assert(
          await tab.js(`(()=>{
          const cards=[...document.querySelectorAll(".token-card")];
          const [first,second]=cards.map(c=>c.getBoundingClientRect());
          const fits=cards.every(c=>{const pack=c.querySelector(".pack-face").getBoundingClientRect(),actions=c.querySelector(".page-actions").getBoundingClientRect();
          return pack.width>80&&pack.left>=c.querySelector(".token-card-head").getBoundingClientRect().right-2&&(pack.bottom<=actions.top+2||pack.left>=actions.right-2)&&pack.right<=c.getBoundingClientRect().right&&actions.right<=c.getBoundingClientRect().right});
          return fits&&(second?(innerWidth>960?second.left>first.right:second.top>first.bottom):first.width>=document.querySelector(".my-pages ul").clientWidth-1);
        })()`),
        );
        if (state === "your-pages-drafts")
          assert(
            await tab.js(
              'document.querySelector(".draft-note").textContent==="Not published yet"&&!document.querySelector(".token-card[data-live=false] .page-stats")&&!!document.querySelector(".token-card[data-live=false] .btn.primary")',
            ),
          );
        else
          assert(
            await tab.js(
              `document.querySelector('.my-pages a[href^="https://kasor.app/tokens/"]')?.textContent==='kasor.app/tokens/DezX…B263'`,
            ),
          );
        assert.equal(await tab.js('document.querySelectorAll(".page-actions button").length'), count * 2);
      } else if (state === "your-pages-empty") {
        assert(
          await tab.js(
            '!!document.querySelector(".tokens-empty .btn.primary")&&!document.querySelector(".page-options")',
          ),
        );
      }
      await tab.js('document.querySelector(".account-menu button").click()');
      assert(
        await tab.waitFor(
          `document.querySelector('.account-menu a[href="/token-pack/pages"]')?.textContent.trim()==="Your communities"`,
        ),
      );
    }
    console.log(width, "PASS entry states, stage placement and access on selection");
  }
  await tab.close();
} finally {
  browser.stop();
}

/**
 * @param {import("./cdp.mjs").Tab} tab
 * @param {number} width
 */
async function compareScale(tab, width) {
  const measure = () => {
    /** @param {string} selector */
    const find = (selector) => document.querySelector(selector);
    /** @param {string} selector */
    const css = (selector) => {
      const element = find(selector);
      return element && getComputedStyle(element);
    };
    /** @param {string} selector */
    const requiredCss = (selector) => {
      const style = css(selector);
      if (!style) throw new Error(`Missing ${selector}`);
      return style;
    };
    const header = ".site-header";
    const box = find(header)?.getBoundingClientRect();
    const content = ".token-studio, .page, .packs-screen, .card-page";
    return {
      header: box && {
        left: box.left,
        width: box.width,
        rule: requiredCss(header).borderBottomWidth,
        padding: requiredCss(header).paddingBlock,
        logo: requiredCss(".site-header .wordmark").fontSize,
        link: css(".header-link")?.fontSize,
        wallet: css(".site-header .btn")?.fontSize,
      },
      maxWidth: css(content)?.maxWidth,
      pad: css(content)?.paddingInline,
      title: css("h1")?.fontSize,
      body: css(
        ".creator-intro, .studio-panel, .my-pages, .cards-screen, .tk-home .tk-hero > .tk-note, .card-page-body",
      )?.fontSize,
      buttons: [
        ...new Set(
          [...document.querySelectorAll("main .btn, .token-studio .btn")]
            .filter((b) => !b.closest(header) && b.getClientRects().length)
            .map((b) => `${b.className} ${getComputedStyle(b).fontSize}/${getComputedStyle(b).minHeight}`),
        ),
      ],
    };
  };
  let cards;
  for (const [path, ready] of [
    ["/cards", ".cards-head h1"],
    ["/", "#tk-q"],
    ["/dev/screens/owned", ".card-page h1"],
    ["/dev/screens/creator-tokens", ".creator-list button"],
    ["/dev/screens/studio-sheet", ".studio-heading h1"],
    ["/dev/screens/your-pages", ".token-card .page-actions"],
  ]) {
    await tab.send("Page.navigate", { url: base + path });
    assert(
      await tab.waitFor(
        `location.pathname===${JSON.stringify(path)} && document.querySelector('${ready}') && document.fonts.status==="loaded"`,
        45000,
      ),
      path,
    );
    const result = await tab.js(`(${measure})()`);
    if (path === "/") assert(result.body, "Discovery body text must have a measured font size");
    console.log(width, path, JSON.stringify(result));
    if (path === "/cards") cards = result;
    if (process.env.MEASURE_ONLY || !/creator-tokens|studio-sheet|your-pages/.test(path)) continue;
    assert.deepEqual(result.header, cards.header, `${path} header`);
    assert.equal(result.maxWidth, cards.maxWidth);
    assert.equal(result.pad, cards.pad);
    assert.equal(result.body, cards.body);
    if (width > 800 || !path.endsWith("studio-sheet")) assert.equal(result.title, cards.title);
  }
}
