// Local fixture journey. No creator, wallet or transaction endpoint.
import assert from "node:assert/strict";
import { openTab, startChromium } from "./cdp.mjs";

const base = process.env.BASE_URL ?? "http://127.0.0.1:3198";
assert.match(base, /^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
const first = "So11111111111111111111111111111111111111112";
const second = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const browser = await startChromium({ name: "mint-page" });
async function expectPage(tab, expression) {
  if (!(await tab.waitFor(expression, 45000)))
    assert.fail(expression + " " + JSON.stringify(await tab.read()).slice(0, 500));
}
const packs = [25, 50].map((price) => ({
  code: "pokemon_" + price,
  name: price === 25 ? "Pokémon Meadow" : "Pokémon Creek",
  price,
  category: { id: "pokemon", chip: "pokemon", label: "Pokémon", order: 10 },
  isPublic: true,
  buybackPct: 85,
  tiers: [
    { key: "common", odds: 0.75, from: 13, to: 30, stock: 10 },
    { key: "rare", odds: 0.25, from: 31, to: 500, stock: 5 },
  ],
}));
const unexpected = [];
const replies = [];
let pagesDown = false;
let packsHeld;
async function visit(mint, width, height) {
  const tab = await openTab(browser.cdpUrl, "about:blank");
  const { send, on } = tab;
  const logo = await tab.js(
    `(()=>{const canvas=document.createElement("canvas"); canvas.width=canvas.height=64;const ctx=canvas.getContext("2d");ctx.fillStyle="black";ctx.fillRect(0,0,64,64);ctx.fillStyle="white";ctx.fillRect(16,8,32,48);return canvas.toDataURL()})()`,
  );
  await send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    mobile: width < 500,
    deviceScaleFactor: 1,
  });
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source:
      'Object.defineProperty(navigator,"clipboard",{value:{writeText:async text=>{window.copied=text}}})',
  });
  const cancelled = new Set();
  await send("Network.enable");
  await send("Fetch.enable", { patterns: [{ urlPattern: "*/api/*" }] });
  on(({ method, params }) => {
    if (method === "Network.loadingFailed" && params.canceled) cancelled.add(params.requestId);
    if (method !== "Fetch.requestPaused") return;
    const { requestId, request } = params;
    const url = new URL(request.url);
    let body;
    const identity = {
      image: mint === first ? logo : undefined,
      mint,
      network: "mainnet",
      symbol: "SAME",
      name: mint === first ? "River" : "Forest",
      decimals: 6,
    };
    if (url.pathname === "/api/packs") body = { packs };
    else if (url.pathname === "/api/tokens/" + mint) body = identity;
    else if (url.pathname === "/api/tokens/" + second)
      body = { ...identity, mint: second, name: "Forest", image: undefined };
    else if (url.pathname === "/api/coins/trending") body = { coins: [] };
    else if (url.pathname === "/api/checkout/pages") body = undefined;
    else if (url.pathname === "/api/checkout/discovery") body = { mostOpened: [] };
    else if (url.pathname.startsWith("/api/packs/"))
      body = { items: [{ address: first, name: "Meadow Card" }] };
    else if (url.pathname === "/api/tokens/" + mint + "/packs")
      body = {
        token: identity,
        checkedAt: Date.now() - 120000,
        packs: packs.map((p) => ({
          ...p,
          eligibility: { state: "unavailable", reason: "Swap quote expired." },
        })),
      };
    else unexpected.push(request.url);
    if (request.method !== "GET") unexpected.push(request.method);
    const held = url.pathname === "/api/packs" ? packsHeld : undefined;
    replies.push(
      (held ?? Promise.resolve()).then(() => send("Fetch.fulfillRequest", {
        requestId,
        responseCode:
          pagesDown && url.pathname === "/api/checkout/pages" ? 503 : body ? 200 : 404,
        responseHeaders: [{ name: "content-type", value: "application/json" }],
        body: Buffer.from(JSON.stringify(body ?? {})).toString("base64"),
      })).catch((error) => ({ error, networkId: params.networkId, cancelled, url: request.url })),
    );
  });
  await send("Page.navigate", { url: base + "/?token=" + mint + "&ref=test" });
  await expectPage(tab, 'document.body.innerText.includes("Rip · $25")');
  if (process.env.SHOT_DIR) {
    await expectPage(
      tab,
      'document.fonts.status==="loaded" && document.querySelector(".selected .pack-face img")?.naturalWidth>0',
    );
    await tab.shot(process.env.SHOT_DIR + "/" + width + ".png");
  }
  return tab;
}
try {
  const tab = await openTab(browser.cdpUrl, "about:blank");
  await tab.send("Page.navigate", { url: base + "/?token=" + first + "&token=" + second });
  await expectPage(tab, 'document.body.innerText.includes("Conflicting")');
  console.log("PASS conflicting mints");
  for (const [input, problem] of [
    ["bad", "not a Solana"],
    [first + "&network=eth", "Unsupported network"],
    ["", "not a Solana"],
  ]) {
    await tab.send("Page.navigate", { url: base + "/?token=" + input });
    await expectPage(tab, 'document.body.innerText.includes("' + problem + '")');
    assert.doesNotMatch((await tab.read()).text, /Rip ·/);
  }
  console.log("PASS invalid and unsupported links");
  const a = await visit(first, 1440, 900);
  const b = await visit(second, 390, 844);
  for (const [t, mint, name] of [
    [a, first, "River"],
    [b, second, "Forest"],
  ]) {
    await expectPage(t, 'document.body.innerText.includes("' + name + '")');
    await t.js(t.button("Copy link") + ".click()");
    assert.equal(await t.js("window.copied"), base + "/?token=" + mint);
    assert.doesNotMatch(
      (await t.read()).text,
      /Borrow|Pack Split|Rip again|Pack or Pump|Swap quote expired/i,
    );
    assert.equal(await t.js("document.documentElement.scrollWidth<=innerWidth"), true);
  }
  const seals = '[...document.querySelectorAll(".pack-face svg path")].map(p=>p.getAttribute("d"))';
  await expectPage(a, 'document.querySelector(".tk-logo")?.naturalWidth>0');
  const art = await a.js(seals);
  assert.equal(new Set(art).size, 1);
  assert.notEqual(art[0], (await b.js(seals))[0]);
  console.log("PASS distinct token seal and neutral fallback");
  await a.js('document.querySelector("header a").click()');
  await expectPage(a, '!!document.querySelector("input[type=search]")');
  await a.js(
    `{const data=new DataTransfer();data.setData("text/plain","${second}");document.querySelector("input[type=search]").dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true}))}`,
  );
  await expectPage(a, 'document.body.innerText.includes("Forest") && !!document.querySelector(".pack-face")');
  assert.deepEqual(await a.js(seals), await b.js(seals));
  await a.js("history.back()");
  await expectPage(a, '!!document.querySelector("input[type=search]")');
  await a.js("history.back()");
  await expectPage(
    a,
    'document.body.innerText.includes("River") && document.querySelector(".tk-logo")?.naturalWidth>0',
  );
  assert.deepEqual(await a.js(seals), art);
  console.log("PASS switch and return in one tab");
  const c = await visit(second, 360, 640);
  for (const t of [a, b, c]) {
    assert.match((await t.read()).text, /Odds and value/);
    const width = await t.js("innerWidth");
    assert.equal(
      await t.js(
        'document.querySelector(".mint-address").title===new URL(location.href).searchParams.get("token")',
      ),
      true,
    );
    assert.equal(
      await t.js(
        '[...document.querySelectorAll(".mint-address code")].filter((c) => c.offsetParent).length',
      ),
      1,
    );
    const contrast = await t.js(`(()=>{
      const luminance = ([r,g,b]) => [r,g,b].reduce((sum,value,i)=>{
        const v=value/255;
        return sum+[.2126,.7152,.0722][i]*(v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
      },0);
      const ground=luminance([7,9,12]);
      return Math.min(...[".tk-name",".mint-address code"].map(selector=>
      (luminance(getComputedStyle(document.querySelector(selector)).color.match(/\\d+/g).map(Number))+.05)/(ground+.05)));
    })()`);
    assert(contrast >= 4.5, "Header contrast " + contrast);
    console.log("PASS minimum header contrast", width, contrast.toFixed(2));
    assert.equal(await t.js("document.documentElement.scrollWidth<=innerWidth"), true);
    await t.js('document.querySelector(".price-filter > button").click()');
    await expectPage(t, 'Boolean(document.querySelector(".price-menu"))');
    await t.js(
      '[...document.querySelectorAll(".price-menu button")].find((b) => b.textContent === "$50").click()',
    );
    await expectPage(t, 'document.body.innerText.includes("Rip · $50")');
    await t.js('document.querySelector(".pack-title a").click()');
    await expectPage(t, 'document.body.innerText.includes("Latest pulls")');
    await t.send("Page.reload");
    await expectPage(
      t,
      'document.body.innerText.includes("Latest pulls") && document.body.innerText.includes("Pokémon Creek")',
    );
    // A Pack's own screen: back arrow, its name above the Pack on the stage, Rip pinned to the window's foot.
    assert.deepEqual(
      await t.js(`(() => {
        const screen = document.querySelector(".mint-pack");
        const title = screen.querySelector(".pack-title").getBoundingClientRect();
        const stage = screen.querySelector(".pack-stage").getBoundingClientRect();
        return {
          back: !!screen.querySelector('a.back-arrow[aria-label="Back to Packs"]'),
          titleAboveStage: title.bottom <= stage.top,
          art: screen.querySelector(".pack-page-art img, .pack-page-art canvas, .pack-page-art .pack") !== null,
          ripPinned: getComputedStyle(screen.querySelector(".rip-bar")).position === "fixed",
          carousel: !!document.querySelector(".mint-store .carousel"),
        };
      })()`),
      { back: true, titleAboveStage: true, art: true, ripPinned: true, carousel: false },
    );
    await t.js('document.querySelector("#tab-pulls").click()');
    await expectPage(t, 'document.body.innerText.includes("Meadow Card")');
    await t.js('document.querySelector("main a.rip").click()');
    await expectPage(t, 'document.body.innerText.includes("Swap quote expired.")');
    await t.js('document.querySelector("a.tc-text").click()');
    await expectPage(
      t,
      'document.body.innerText.includes("Rip · $50") && location.search.includes("token="+(innerWidth===1440?"' +
        first +
        '":"' +
        second +
        '"))',
    );
    console.log("PASS details, reload, pulls, checkout restriction and return", await t.js("innerWidth"));
  }
  pagesDown = true;
  await a.send("Page.bringToFront");
  await a.send("Page.reload");
  await expectPage(a, 'document.body.innerText.includes("Rip · $")');
  await a.js(`window.blanked = 0;
    new MutationObserver(() => {
      if (document.querySelector(".sk-token-packs")) window.blanked += 1;
    }).observe(document.body, { childList: true, subtree: true })`);
  for (let i = 0; i < 3; i += 1) {
    await a.js('window.dispatchEvent(new Event("visibilitychange"))');
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  assert.equal(await a.js("window.blanked"), 0);
  assert.match((await a.read()).text, /Rip · \$/);
  pagesDown = false;
  console.log("PASS the Packs stay drawn while the creator design cannot be read");
  // The wait for a Pack's own screen is that screen: its parts stand where the Pack's then stand, with no shelf.
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ]) {
    await a.send("Emulation.setDeviceMetricsOverride", { width, height, mobile: width < 500, deviceScaleFactor: 1 });
    let release;
    packsHeld = new Promise((resolve) => {
      release = resolve;
    });
    await a.send("Page.navigate", { url: base + "/?token=" + first + "&pack=pokemon_50&details=1" });
    await expectPage(a, 'Boolean(document.querySelector(".sk-token-packs .mint-pack .pack-stage"))');
    const parts = `(() => {
      const box = (selector) => {
        const r = document.querySelector(".mint-pack " + selector).getBoundingClientRect();
        return { top: Math.round(r.top + scrollY), height: Math.round(r.height) };
      };
      return {
        shelf: !!document.querySelector(".mint-store .carousel, .mint-store .chips"),
        title: box(".pack-title"), facts: box(".pack-facts"), stage: box(".pack-stage"),
        art: box(".pack-page-art"), rip: box(".rip-bar .rip, .rip-bar .sk-btn"),
      };
    })()`;
    await new Promise((resolve) => setTimeout(resolve, 400));
    const waiting = await a.js(parts);
    release();
    packsHeld = undefined;
    await expectPage(a, 'document.body.innerText.includes("Rip · $50") && !document.querySelector(".sk-token-packs")');
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.deepEqual(waiting, await a.js(parts), "the wait for a Pack's screen is laid out differently at " + width);
    console.log("PASS a Pack's screen waits in its own layout", width);
  }
  // Navigation may cancel a read before the fixture reaches Chromium. Require the matching cancellation event.
  for (const result of await Promise.all(replies)) {
    if (!result.error) continue;
    if (!result.cancelled.has(result.networkId) || !result.error.message.includes("Invalid InterceptionId"))
      throw result.error;
    console.log("Confirmed cancelled read", result.url);
  }
  assert.deepEqual(unexpected, []);
  console.log("PASS same ticker in separate tabs, no creator or quote required");
} finally {
  browser.stop();
}
