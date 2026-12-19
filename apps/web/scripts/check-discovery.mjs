// @ts-check
// Local browser journey. Market responses are fixtures. No wallet or purchase is needed.

import assert from "node:assert/strict";
import { mintPath } from "../src/lib/routes.ts";
import { openTab, startChromium } from "./cdp.mjs";

const base = process.env.BASE_URL ?? "http://127.0.0.1:3112";
assert.match(base, /^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
const mints = ["So11111111111111111111111111111111111111112", "11111111111111111111111111111111"];
const tokens = mints.map((mint) => ({
  mint,
  name: "Example",
  symbol: "EX",
  chain: "Solana",
  listed: false,
  supported: true,
  liquidityUsd: 1000,
}));
const browser = await startChromium({ name: "discovery" });
try {
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
    [360, 640],
  ]) {
    const { send, js, waitFor, close, read } = await openTab(browser.cdpUrl, "about:blank");
    /** @param {string} test */
    const expectPage = async (test) => {
      if (!(await waitFor(test, 45000))) throw Error(`${test} ${JSON.stringify(await read())}`);
    };
    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      mobile: width < 800,
      deviceScaleFactor: 1,
    });
    await send("Page.addScriptToEvaluateOnNewDocument", {
      source: `
      const realFetch = window.fetch;
      window.fetch = async (url, options) => {
        if (url === "/api/tokens/${mints[0]}") return Response.json({...(${JSON.stringify(tokens[0])}),network:"mainnet",decimals:9});
        if (url === "/api/packs") return Response.json({packs:[{
          code:"pokemon_25",name:"Pokémon Meadow",price:25,isPublic:true,buybackPct:85,
          category:{id:"pokemon",chip:"pokemon",label:"Pokémon",order:10},
          tiers:[{key:"common",odds:1,from:13,to:30,stock:10}]
        }]});
        if (url === "/api/coins/trending") return Response.json({coins:[]});
        if (url === "/api/tokens/find?q=EX") return Response.json({query:"EX",tokens:${JSON.stringify(tokens)},attribution:{text:"CoinGecko",url:"https://www.coingecko.com"}});
        if (url === "/api/tokens/${mints[1]}")
          return Response.json({code:"UNKNOWN_TOKEN", error:"Unknown test token"},{status:404});
        return realFetch(url,options);
      };
    `,
    });
    await send("Page.navigate", { url: `${base}/` });
    await expectPage(
      'document.querySelector("input[type=search]") && document.body.innerText.includes("Find a token")',
    );
    await expectPage(
      'document.body.innerText.includes("Packs for token communities") && !document.querySelector(".tk-strip")',
    );
    assert(
      await js(
        "!!document.querySelector('a[href=\"/token-pack/preview\"]') && !document.querySelector('a[href^=\"/packs/\"]')",
      ),
    );
    await js(
      'document.querySelector("input[type=search]").value="EX"; document.querySelector("input[type=search]").form.requestSubmit()',
    );
    await expectPage("document.querySelectorAll(\"main a[href^='/tokens/']\").length===2");
    /** @type {{mint:string,path:string,x:number}[]} */
    const rows = await js(
      `[...document.querySelectorAll('main a[href^="/tokens/"]')].map(a=>({mint:a.querySelector("code").textContent,path:a.pathname,x:a.getBoundingClientRect().left}))`,
    );
    assert.deepEqual(
      rows.map((r) => r.mint),
      mints,
    );
    // A search keeps the finder as it stands: the title and search stay, the matches list under them in one column.
    assert.equal(rows[0].x, rows[1].x);
    assert(
      await js(
        `(() => { const hero = document.querySelector(".tk-hero"); return hero.dataset.searching === "true" && !!hero.querySelector(".tk-title") && hero.querySelectorAll('.tk-answers a[href^="/tokens/"]').length === 2; })()`,
      ),
      "the matches are not listed under the search",
    );
    assert(await js("document.documentElement.scrollWidth <= innerWidth"));
    await js(`document.querySelector('main a[href="${mintPath(mints[1])}"]').click()`);
    await expectPage(
      `location.pathname==="${mintPath(mints[1])}" && !location.search && document.body.innerText.includes("Unknown test token")`,
    );
    await js("history.back()");
    await expectPage('document.querySelector("input[type=search]")?.value==="EX"');
    await js(`{
      const data = new DataTransfer();
      data.setData("text/plain", "${mints[1]}");
      document.querySelector("input[type=search]").dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true}));
    }`);
    await expectPage(`location.pathname==="${mintPath(mints[1])}" && !location.search`);
    await js("window.beforeReload=true");
    await send("Page.reload");
    await expectPage(
      `!window.beforeReload && document.body.innerText.includes("Unknown test token") && document.body.innerText.includes("${mints[1]}")`,
    );
    await js("document.querySelector(\"header a[href='/']\").click()");
    await expectPage(
      'location.pathname==="/" && !location.search && document.querySelector("input[type=search]")?.value===""',
    );
    await expectPage("!/most opened/i.test(document.body.innerText)");
    await js('location.href="/?q=EX"');
    await expectPage(`!!document.querySelector('main a[href="${mintPath(mints[0])}"]')`);
    await js(`document.querySelector('main a[href="${mintPath(mints[0])}"]').click()`);
    await expectPage(
      `location.pathname==="${mintPath(mints[0])}" && document.body.innerText.includes("Rip · $25")`,
    );
    for (const path of [
      "/?c=pokemon&pack=pokemon_25",
      "/packs/pokemon_25",
      "/packs/pokemon_25/pack-or-pump",
      "/packs/pokemon_25/split",
    ]) {
      await js("window.beforeNavigation=true");
      await send("Page.navigate", { url: base + path });
      await expectPage(
        '!window.beforeNavigation && location.pathname==="/" && !!document.querySelector("input[type=search]")',
      );
    }
    console.log("PASS discovery", width, height);
    await close();
  }
  {
    // The finder arrives whole: hidden while its trends are still on the way, then title, strip and Card photos at once,
    // and each visit draws other Cards.
    const { send, js, waitFor, close } = await openTab(browser.cdpUrl, "about:blank");
    await send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 900,
      mobile: false,
      deviceScaleFactor: 1,
    });
    await send("Page.addScriptToEvaluateOnNewDocument", {
      source: `
      const realFetch = window.fetch;
      const franchises = ["pokemon","onepiece","baseball","basketball","football","riftbound"];
      const photo = (code, n) => "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="100"><title>' + code + n + '</title><rect width="60" height="100" fill="teal"/></svg>');
      window.fetch = async (url, options) => {
        if (url === "/api/packs") return Response.json({packs: franchises.map((id, order) => ({
          code:id+"_25",name:id,price:25,isPublic:true,buybackPct:85,
          category:{id,chip:id,label:id,order},
          tiers:[{key:"common",odds:1,from:13,to:30,stock:10}]
        }))});
        const cards = /^\\/api\\/packs\\/([a-z]+_25)\\?view=cards$/.exec(url);
        if (cards) return Response.json({items:[1,2,3,4,5,6].map((n) => ({address:cards[1]+n,name:"Card",image:photo(cards[1],n)}))});
        if (url === "/api/coins/trending") {
          await new Promise((r) => setTimeout(r, 1200));
          const coin = {mint:"${mints[0]}",symbol:"EX",name:"Example"};
          return Response.json({coins:[{...coin,change24h:-3.21,range:{state:"measured",coin}}]});
        }
        return realFetch(url,options);
      };
    `,
    });
    const seen = new Set();
    for (let visit = 0; visit < 6; visit++) {
      await send("Page.navigate", { url: `${base}/` });
      assert(await waitFor('!!document.querySelector(".tk-home")', 45000), "the finder never drew");
      const held = await js(
        `(() => { const home = document.querySelector(".tk-home"); return { ready: home.dataset.ready, opacity: getComputedStyle(document.body).opacity, strip: !!document.querySelector(".tk-strip") }; })()`,
      );
      assert.deepEqual(
        held,
        { ready: "false", opacity: "0", strip: false },
        "the finder showed before its trends",
      );
      assert(await waitFor('document.querySelector(".tk-home").dataset.ready === "true"', 10000));
      const shown = await js(
        `(() => ({ strip: document.querySelector(".tk-strip")?.innerText ?? "", slabs: [...document.querySelectorAll(".tk-slab")].map((i) => i.complete && i.naturalWidth > 0 ? i.src : "not loaded") }))()`,
      );
      assert(
        await waitFor('getComputedStyle(document.body).opacity === "1"', 3000),
        "the page stayed hidden after the finder was ready",
      );
      assert.match(shown.strip, /EX\s*−3\.2%/);
      assert.equal(shown.slabs.length, 4, JSON.stringify(shown.slabs));
      assert(!shown.slabs.includes("not loaded"), "a Card photo was shown before it had loaded");
      assert.equal(new Set(shown.slabs).size, 4);
      if (visit === 0) {
        const top = await js(`document.querySelector(".tk-title").getBoundingClientRect().top`);
        await js(
          'document.querySelector("input[type=search]").value="zzzz"; document.querySelector("input[type=search]").form.requestSubmit()',
        );
        assert(await waitFor('location.search === "?q=zzzz"', 10000));
        const kept = await js(
          `(() => ({ top: document.querySelector(".tk-title").getBoundingClientRect().top, slabs: [...document.querySelectorAll(".tk-slab")].map((i) => i.src), strip: !!document.querySelector(".tk-strip") }))()`,
        );
        assert.deepEqual(
          kept,
          { top, slabs: shown.slabs, strip: true },
          "a search moved or redrew the finder",
        );
        await send("Emulation.setDeviceMetricsOverride", {
          width: 390,
          height: 844,
          mobile: true,
          deviceScaleFactor: 1,
        });
        const phone = await js(
          `(() => ({ runs: getComputedStyle(document.querySelector(".tk-strip-track")).animationName, slabs: [...document.querySelectorAll(".tk-slab")].filter((i) => i.getClientRects().length).length, wide: document.documentElement.scrollWidth <= innerWidth }))()`,
        );
        assert.deepEqual(phone, { runs: "tk-strip-run", slabs: 4, wide: true });
        await send("Emulation.setDeviceMetricsOverride", {
          width: 1440,
          height: 900,
          mobile: false,
          deviceScaleFactor: 1,
        });
      }
      seen.add(shown.slabs.join());
    }
    assert(seen.size >= 4, `six visits drew only ${seen.size} different sets of Cards`);
    console.log("PASS the finder arrives whole and draws other Cards each visit", seen.size, "of 6");
    await close();
  }
} finally {
  await browser.stop();
}

// Exact-tree reuse check comment for beta verification.

// Exact-tree reuse deploy check for beta.

// Deliberate failing shard check for beta verification.
