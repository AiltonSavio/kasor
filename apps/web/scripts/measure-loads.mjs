// @ts-check
// BASE_URL=https://devnet.kasor.app [ONLY=home,pack] node scripts/measure-loads.mjs [--routes | --public-only | --wallet-only]
// JSON lines. One throwaway demo wallet buys a $25 pack, borrows, and repays at the end.
import assert from "node:assert/strict";
import {
  BORROW_BUTTON,
  connectDemoWallet,
  openTab,
  press,
  requireBaseUrl,
  STORIES_SEEN,
  setPhoneMetrics,
  sleep,
  startChromium,
} from "./cdp.mjs";
import { measureRoutes } from "./measure-routes.mjs";
import { readPackTargets } from "./token-pack-targets.mjs";

/** @typedef {"home"|"pack"|"cards"|"card"|"loan"|"split"} Screen */
/** @typedef {{path:string,at:number,ms:number,raw:number,compressed:number,transfer:number,type:string}} Resource */
/** @type {Record<Screen,Partial<Record<"first"|"later"|"back"|"fresh"|"js",number>>> & {sharedMs:number}} */
const budgets = {
  // Milliseconds, bytes. The spec gives no time target for Loan or Split.
  home: { first: 1500, back: 200, js: 2_520_781 },
  pack: { first: 1000, back: 200 },
  // `later` is a returning wallet's copy of its last visit, `fresh` this visit's read replacing it.
  cards: { first: 3000, later: 300, back: 200, fresh: 3000, js: 700_000 },
  card: { first: 1500, back: 200, js: 700_000 },
  loan: {},
  split: {},
  sharedMs: 500,
};
const origin = new URL(requireBaseUrl(process.env.BASE_URL)).origin;
/** @param {string} path */
const json = async (path) => {
  const answer = await fetch(origin + path);
  assert(answer.ok, `${path} ${answer.status}`);
  return answer.json();
};
if (process.argv.includes("--routes")) {
  const pulls = await json("/api/packs/pokemon_25?view=pulls");
  await measureRoutes(origin, pulls.items[0].address, budgets.sharedMs);
} else {
  assert.equal(
    (await fetch(origin, { method: "HEAD", redirect: "error" })).headers.get("x-kasor-network"),
    "devnet",
  );
  await run();
}

async function run() {
  const browser = await startChromium({ name: "measure-loads" });
  /** @type {import("./cdp.mjs").Tab|undefined} */
  let setup;
  let cardPath,
    borrowStarted = false;
  /** @param {string} what */
  const receipt = async (what) => {
    assert(setup);
    const link = `document.querySelector('a[title="View the ${what} on the explorer"]')`;
    return (await setup.waitFor(`Boolean(${link})`, 8000)) ? setup.js(`${link}.href`) : undefined;
  };
  try {
    /** @param {string} name */
    const wanted = (name) => !process.env.ONLY || process.env.ONLY.split(",").includes(name);
    const publicScreens = !process.argv.includes("--wallet-only");
    const wallet = !process.argv.includes("--public-only");
    const targets =
      wallet || (publicScreens && (wanted("pack") || wanted("split")))
        ? await readPackTargets(origin)
        : undefined;
    /**
     * @param {Screen} name
     * @param {string|undefined} path
     * @param {string} ready
     */
    const measure = async (name, path, ready) => {
      if (!wanted(name)) return;
      if (name === "split" && !path) {
        console.log(
          JSON.stringify({
            name,
            fail: true,
            error: "Set MINT to a published token page offering Pack Split",
          }),
        );
        process.exitCode = 1;
        return;
      }
      assert(path);
      const arrived = path.includes("?")
        ? `location.pathname + location.search === ${JSON.stringify(path)}`
        : `location.pathname === ${JSON.stringify(path)}`;
      for (const speed of ["full", "4g"]) {
        const open = async () => {
          const tab = await openTab(browser.cdpUrl, "about:blank");
          const pending = new Set();
          let lastActivity = performance.now();
          // Every chain read through the RPC proxy, by method and account, to find one read twice on arrival.
          /** @type {{at:number,key:string}[]} */
          const rpcLog = [];
          tab.on(({ method, params }) => {
            if (
              method === "Network.requestWillBeSent" &&
              new URL(params.request.url).pathname === "/api/rpc"
            ) {
              for (const call of [JSON.parse(params.request.postData ?? "null")].flat())
                if (call)
                  rpcLog.push({
                    at: Date.now(),
                    key: `${call.method} ${typeof call.params?.[0] === "string" ? call.params[0] : ""}`.trim(),
                  });
            }
            if (
              method === "Network.requestWillBeSent" &&
              (["Image", "Script"].includes(params.type) ||
                /\.(js|webp|png|avif|jpg|svg)(?:[?#]|$)/.test(params.request.url))
            ) {
              pending.add(params.requestId);
              lastActivity = performance.now();
            }
            if (
              (method === "Network.loadingFinished" || method === "Network.loadingFailed") &&
              pending.delete(params.requestId)
            )
              lastActivity = performance.now();
          });
          const settleAssets = async () => {
            const begin = performance.now();
            while (performance.now() - begin < 45000) {
              if (!pending.size && performance.now() - Math.max(begin, lastActivity) >= 2000) return true;
              await sleep(100);
            }
            return false;
          };
          await tab.send("Network.enable");
          await setPhoneMetrics(tab, 2);

          if (speed === "4g") {
            await tab.send("Network.emulateNetworkConditions", {
              offline: false,
              latency: 150,
              downloadThroughput: 1_600_000 / 8,
              uploadThroughput: 750_000 / 8,
            });
            await tab.send("Emulation.setCPUThrottlingRate", { rate: 4 });
          }

          await tab.send("Page.addScriptToEvaluateOnNewDocument", {
            source: `${STORIES_SEEN};performance.setResourceTimingBufferSize(2000);`,
          });
          return { ...tab, rpcLog, settleAssets };
        };
        let tab = await open();
        try {
          if (!["card", "loan", "cards"].includes(name))
            await tab.send("Storage.clearDataForOrigin", { origin, storageTypes: "all" });
          await tab.send("Network.clearBrowserCache");
          for (const visit of /** @type {const} */ (["first", "back", "later"])) {
            const visitWall = Date.now();
            let start = 0,
              documentStart;
            let packTapMs;
            if (visit === "first" && name === "pack") {
              assert(targets);
              await tab.send("Page.navigate", { url: origin + targets.shelf });
              /** @type {string} */
              const link = `document.querySelector('a.pack-title-link[href="${path}"]')`;
              assert(await tab.waitFor(`!!${link}`, 30000), "The token shelf did not offer the Pack");
              await tab.settleAssets();
              const tapped = await tab.js(`(() => {const at = Date.now(); ${link}.click(); return at;})()`);
              assert(
                await tab.waitFor(`${arrived} && (${ready})`, 30000, 20),
                "Pack tap did not draw its data",
              );
              packTapMs = await tab.js(
                `new Promise(resolve => requestAnimationFrame(()=>resolve(Date.now()-${tapped})))`,
              );
              // Measure a direct cold document as well so its bytes are comparable across screens.
              await tab.close();
              tab = await open();
              await tab.send("Network.clearBrowserCache");
            }
            if (visit === "back") {
              /** @type {string} */
              const away = path.startsWith("/?") || path === "/" ? "/cards" : "/";
              /** @type {string} */
              const link = `document.querySelector('a[href="${away}"]')`;
              assert(await tab.js(`!!${link}`), `Missing navigation to ${away}`);
              documentStart = await tab.js("performance.timeOrigin");
              await tab.js(`(${link}).click()`);
              assert(
                await tab.waitFor(`location.pathname === ${JSON.stringify(away)}`),
                "In-app link did not open",
              );
              start = await tab.js("performance.now()");
              await tab.js("history.back()");
            } else {
              if (visit === "later") {
                await tab.close();
                tab = await open();
              }
              await tab.send("Page.navigate", { url: origin + path });
            }
            assert(await tab.waitFor(arrived, 30000, 25), `Did not reach ${path}`);
            if (documentStart) assert.equal(await tab.js("performance.timeOrigin"), documentStart);
            const documentDrawnMs = await tab.js(`new Promise(resolve=>{
              const end=performance.now()+30000;
              function frame() {
                if (${ready}) requestAnimationFrame(()=>resolve(Math.round(performance.now()-${start})));
                else if(performance.now()>end) resolve(null);
                else requestAnimationFrame(frame);
              }
              frame();
            })`);
            // Your Cards drawn from the last visit's saved copy: when this visit's read replaces it.
            const fromLastVisit =
              name === "cards" && (await tab.js("!!document.querySelector('[data-last-visit]')"));
            const freshMs = fromLastVisit
              ? await tab.js(`new Promise(resolve=>{
                  const end=performance.now()+30000;
                  function frame() {
                    if (!document.querySelector('[data-last-visit]')) resolve(Math.round(performance.now()-${start}));
                    else if(performance.now()>end) resolve(null);
                    else requestAnimationFrame(frame);
                  }
                  frame();
                })`)
              : undefined;
            // Include late scripts and images; exclude subsequent ten-second polls.
            const drawnMs = packTapMs ?? documentDrawnMs;
            const assetsSettled = await tab.settleAssets();
            /** @type {Resource[]} */
            const resources =
              await tab.js(`performance.getEntriesByType('resource').filter(r=>r.startTime>=${start}).map(r=>({
              path:new URL(r.name).pathname+new URL(r.name).search, at:Math.round(r.startTime-${start}), ms:Math.round(r.duration), raw:r.decodedBodySize,
              compressed:r.encodedBodySize, transfer:r.transferSize, type:r.initiatorType
            }))`);
            const scripts = resources.filter((r) => r.type === "script" || /\.js(?:\?|$)/.test(r.path));
            const images = resources.filter(
              (r) => r.type === "img" || /\.(webp|png|avif|jpg|svg)(?:\?|$)/.test(r.path),
            );
            /**
             * @param {Resource[]} rows
             * @param {"raw"|"compressed"|"transfer"} key
             */
            const sum = (rows, key) => rows.reduce((n, r) => n + r[key], 0);
            const limit = budgets[name][visit] ?? (visit === "later" ? budgets[name].first : undefined);
            // The screen's own JavaScript: what started before its data was drawn. What starts after is the next
            // screens' code, preloaded, and is reported apart.
            const ownScripts = drawnMs === null ? scripts : scripts.filter((r) => r.at <= drawnMs);
            const jsRaw = sum(ownScripts, "raw");
            const jsPreloaded = sum(scripts, "raw") - jsRaw;
            const failures = [];
            if (!assetsSettled) failures.push("assets still downloading after 45 s");
            if (drawnMs === null) failures.push("screen data never drawn");
            else if (limit !== undefined && drawnMs > limit) failures.push(`draw ${drawnMs} > ${limit} ms`);
            if (
              budgets[name].fresh !== undefined &&
              fromLastVisit &&
              (freshMs === null || freshMs > budgets[name].fresh)
            )
              failures.push(`fresh list ${freshMs} > ${budgets[name].fresh} ms`);
            if (
              budgets[name].js !== undefined &&
              visit === "first" &&
              (name === "home" ? jsRaw > budgets[name].js : jsRaw >= budgets[name].js)
            )
              failures.push(`JavaScript ${jsRaw} exceeds ${budgets[name].js} raw bytes`);
            const arrival = tab.rpcLog.filter(
              (r) => r.at >= visitWall && drawnMs !== null && r.at <= visitWall + drawnMs + 3000,
            );
            const counted = new Map();
            for (const r of arrival) counted.set(r.key, (counted.get(r.key) ?? 0) + 1);
            const readTwice = [...counted].filter(([, n]) => n > 1).map(([key, n]) => `${key} x${n}`);
            const fail = failures.length > 0;
            console.log(
              JSON.stringify({
                name,
                path,
                speed,
                visit,
                drawnMs,
                documentDrawnMs,
                packTapMs,
                fromLastVisit,
                freshMs,
                limit,
                fail,
                failures,
                requests: resources.length,
                chainReads: arrival.length,
                readTwice,
                jsRaw,
                jsPreloaded,
                jsCompressed: sum(scripts, "compressed"),
                imageBytes: sum(images, "transfer"),
                slowest: resources
                  .filter((r) => r.path.startsWith("/api/"))
                  .sort((a, b) => b.ms - a.ms)
                  .slice(0, 3),
                log: resources.map((r) => [r.path, r.transfer, r.at]),
              }),
            );
            if (fail) process.exitCode = 1;
          }
        } catch (error) {
          console.log(JSON.stringify({ name, path, speed, fail: true, error: String(error) }));
          process.exitCode = 1;
        } finally {
          await tab.close();
        }
      }
    };
    /** @param {string} selector */
    const has = (selector) =>
      `document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect().height > 0`;
    for (const [name, path, selector] of /** @type {const} */ ([
      ["home", "/", '.tk-home[data-ready="true"] #tk-q'],
      ["pack", targets?.details, ".mint-pack .pack-page-art .pack-face"],
      ["split", targets?.split, ".split-answer .split-ticket-price"],
    ]))
      if (publicScreens) await measure(name, path, has(selector));

    if (!wallet) return;
    assert(targets?.purchase, "No $25 Pack on sale for this token");
    setup = await openTab(browser.cdpUrl, "about:blank");
    await setup.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });
    await setup.send("Page.navigate", { url: origin + targets.purchase });
    await connectDemoWallet(setup);
    await press(setup, "Rip · $25");
    assert(
      await setup.waitFor("location.pathname.startsWith('/cards/')", 90000),
      "Demo pack purchase failed",
    );
    cardPath = await setup.js("location.pathname");
    console.log(JSON.stringify({ demoCard: cardPath }));
    if (await setup.js("!!document.querySelector('.rip3d')")) await press(setup, "Skip");
    console.log(JSON.stringify({ purchase: await receipt("purchase") }));
    await measure("card", cardPath, has(".owned-head .card-title"));
    await measure("cards", "/cards", has(`a.lit-card[href="${cardPath}"]`));
    if (!wanted("loan")) return;
    await press(setup, BORROW_BUTTON);
    borrowStarted = true;
    await press(setup, "Open long");
    await press(setup, "See your Card");
    console.log(JSON.stringify({ borrow: await receipt("borrow") }));
    await measure("loan", cardPath, `Boolean(${setup.button("Repay (")})`);
  } finally {
    try {
      if (borrowStarted) {
        assert(setup);
        if ((await setup.js("location.pathname")) !== cardPath)
          await setup.send("Page.navigate", { url: origin + cardPath });
        await press(setup, "Repay (");
        assert(
          await setup.waitFor(
            "[...document.querySelectorAll('h1,h2')].some(el => el.innerText === 'Card returned')",
            90000,
          ),
          "Repayment did not finish",
        );
        const repayment = await receipt("repayment");
        assert(
          repayment && new URL(repayment).searchParams.get("cluster") === "devnet",
          "Missing devnet repayment receipt",
        );
        console.log(JSON.stringify({ repaid: cardPath, repayment }));
      }
    } finally {
      browser.stop();
    }
  }
}
