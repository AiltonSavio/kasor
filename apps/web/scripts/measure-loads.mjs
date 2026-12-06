// BASE_URL=https://devnet.kasor.app node scripts/measure-loads.mjs [--routes]
// JSON lines. One throwaway demo wallet buys a $25 pack, borrows, and repays at the end.
import assert from "node:assert/strict";
import { openTab, sleep, startChromium, STORIES_SEEN } from "./cdp.mjs";
import { measureRoutes } from "./measure-routes.mjs";

const budgets = {
  // Milliseconds, bytes. The spec gives no time target for Loan or Split.
  home: {first:1500, back:200}, pack:{first:1000, back:200},
  predictions:{first:1500, back:200, js:700*1024}, market:{first:1500, back:200, js:700*1024},
  cards:{first:3000, later:300, back:200, js:700*1024}, card:{first:1500, back:200, js:700*1024},
  loan:{}, split:{}, sharedMs:500,
};
const origin = new URL(process.env.BASE_URL).origin;
const json = async path => {
  const answer = await fetch(origin + path);
  assert(answer.ok, path + " " + answer.status);
  return answer.json();
};
const markets = await json("/api/pm/markets");
const market = markets.markets[0]?.market ?? markets.closed?.[0];
assert(market, "Provide a hosted market to measure");
if (process.argv.includes("--routes")) {
  const pulls = await json("/api/packs/pokemon_25?view=pulls");
  await measureRoutes(origin, market, pulls.items[0].address, budgets.sharedMs);
} else {
  assert.equal((await fetch(origin, {method:"HEAD", redirect:"error"})).headers.get("x-kasor-network"), "devnet");
  await run();
}

async function press(tab, label) {
  const control = tab.button(label);
  assert(await tab.waitFor(`Boolean(${control})`,60000), "Missing " + label + " at " + await tab.js("location.pathname"));
  await tab.js(`(${control}).click()`);
}

async function run() {
  const browser = await startChromium({name:"measure-loads"});
  let setup, cardPath, drawn = false;
  try {
    const measure = async (name,path,ready) => {
      for (const speed of ["full","4g"]) {
        const open = async () => {
          const tab = await openTab(browser.cdpUrl,"about:blank");
          await tab.send("Network.enable");
          await tab.send("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:2,mobile:true});
          if (speed === "4g") {
            await tab.send("Network.emulateNetworkConditions",{offline:false,latency:150,downloadThroughput:1_600_000/8,uploadThroughput:750_000/8});
            await tab.send("Emulation.setCPUThrottlingRate",{rate:4});
          }
          await tab.send("Page.addScriptToEvaluateOnNewDocument",{source:STORIES_SEEN + ";performance.setResourceTimingBufferSize(2000);"});
          return tab;
        };
        let tab = await open();
        try {
          await tab.send("Network.clearBrowserCache");
          for (const visit of ["first","back","later"]) {
            let start = 0;
            if (visit === "back") {
              const away = path === "/" ? "/cards" : "/";
              const link = `document.querySelector('a[href="${away}"]')`;
              assert(await tab.js(`!!${link}`), "Missing navigation to " + away);
              const doc = await tab.js("performance.timeOrigin");
              await tab.js(`(${link}).click()`);
              assert(await tab.waitFor(`location.pathname === ${JSON.stringify(away)}`), "In-app link did not open");
              start = await tab.js("performance.now()");
              await tab.js("history.back()");
              assert.equal(await tab.js("performance.timeOrigin"),doc);
            } else {
              if (visit === "later") { await tab.close(); tab = await open(); }
              await tab.send("Page.navigate",{url:origin + path});
            }
            assert(await tab.waitFor(`location.pathname === ${JSON.stringify(path)}`,30000,25),"Did not reach " + path);
            const drawnMs = await tab.js(`new Promise(resolve=>{
              const end=performance.now()+30000;
              function frame() {
                if (${ready}) requestAnimationFrame(()=>resolve(Math.round(performance.now()-${start})));
                else if(performance.now()>end) resolve(null);
                else requestAnimationFrame(frame);
              }
              frame();
            })`);
            // Include late scripts and images; exclude subsequent ten-second market polls.
            await sleep(2500);
            const resources = await tab.js(`performance.getEntriesByType('resource').filter(r=>r.startTime>=${start}).map(r=>({
              path:new URL(r.name).pathname+new URL(r.name).search, ms:Math.round(r.duration), raw:r.decodedBodySize,
              compressed:r.encodedBodySize, transfer:r.transferSize, type:r.initiatorType
            }))`);
            const scripts = resources.filter(r=>r.type==="script" || /\.js(?:\?|$)/.test(r.path));
            const images = resources.filter(r=>r.type==="img" || /\.(webp|png|avif|jpg|svg)(?:\?|$)/.test(r.path));
            const sum = (rows,key)=>rows.reduce((n,r)=>n+r[key],0);
            const limit = budgets[name][visit] ?? (visit==="later" ? budgets[name].first : undefined);
            const jsRaw = sum(scripts,"raw");
            const fail = drawnMs === null || drawnMs > limit || (visit==="first" && jsRaw >= budgets[name].js);
            console.log(JSON.stringify({name,path,speed,visit,drawnMs,limit,fail,requests:resources.length,
              jsRaw,jsCompressed:sum(scripts,"compressed"),imageBytes:sum(images,"transfer"),
              slowest:resources.filter(r=>r.path.startsWith("/api/")).sort((a,b)=>b.ms-a.ms).slice(0,3),
              log:resources.map(r=>[r.path,r.transfer])}));
            if (fail) process.exitCode=1;
          }
        } catch(error) {
          console.log(JSON.stringify({name,path,speed,fail:true,error:String(error)}));
          process.exitCode=1;
        } finally { await tab.close(); }
      }
    };
    const has = selector => `document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect().height > 0`;
    for (const [name,path,selector] of [
      ["home","/",".pack-title-link"],["pack","/packs/pokemon_25",".pack-page-art"],
      ["predictions","/predictions","a.mk-open, .mk-empty .empty-line"],
      ["market","/predictions/"+market,".market-screen:not([aria-busy]) .ms-title"],
      ["split","/packs/pokemon_25/split",".split-answer-price"],
    ]) await measure(name,path,has(selector));

    setup = await openTab(browser.cdpUrl,"about:blank");
    await setup.send("Page.addScriptToEvaluateOnNewDocument",{source:STORIES_SEEN});
    await setup.send("Page.navigate",{url:origin+"/?c=onepiece"});
    await press(setup,"Connect wallet");
    await press(setup,"Try with a demo wallet");
    await press(setup,"Rip · $25");
    assert(await setup.waitFor("location.pathname.startsWith('/cards/')",90000), "Demo pack purchase failed");
    cardPath = await setup.js("location.pathname");
    console.log(JSON.stringify({demoCard:cardPath}));
    if(await setup.js("!!document.querySelector('.rip3d')")) await press(setup,"Skip");
    await measure("card",cardPath,has(".owned-head .card-title"));
    await measure("cards","/cards",has(`a.yours-row[href="${cardPath}"]`));
    await press(setup,"Borrow and trade");
    await press(setup,"Open long");
    await press(setup,"See your Card");
    drawn = true;
    await measure("loan",cardPath,`Boolean(${setup.button("Repay (")})`);
  } finally {
    try {
      if (drawn) {
        await press(setup,"Repay (");
        assert(await setup.waitFor('document.body.innerText.includes("Card returned")',60000),"Repayment did not finish");
      }
    } finally { browser.stop(); }
  }
}
