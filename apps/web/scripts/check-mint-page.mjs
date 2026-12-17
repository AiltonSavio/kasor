// @ts-check
// Local fixture journey. No creator, wallet or transaction endpoint.

import assert from "node:assert/strict";
import { address, createKeyPairSignerFromPrivateKeyBytes, getAddressEncoder } from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { mintPath } from "../src/lib/routes.ts";
import { openTab, phoneTab, startChromium } from "./cdp.mjs";

const base = process.env.BASE_URL ?? "http://127.0.0.1:3198";
assert.match(base, /^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
const first = "So11111111111111111111111111111111111111112";
const second = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const browser = await startChromium({ name: "mint-page" });
/**
 * @param {import("./cdp.mjs").Tab} tab
 * @param {string} expression
 */
async function expectPage(tab, expression) {
  if (!(await tab.waitFor(expression, 45000)))
    assert.fail(`${expression} ${JSON.stringify(await tab.read()).slice(0, 500)}`);
}
const packs = [25, 50].map((price) => ({
  code: `pokemon_${price}`,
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
/** @type {string[]} */
const unexpected = [];
/** @type {Promise<{error:Error,networkId:string,cancelled:Set<string>,url:string}|{error?:never}>[]} */
const replies = [];
let pagesDown = false;
/** @type {Promise<void>|undefined} */
let packsHeld;
let tokenDown = false;
/**
 * @param {string} mint
 * @param {number} width
 * @param {number} height
 */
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
    /** @type {unknown} */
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
    else if (url.pathname === `/api/tokens/${mint}`) body = identity;
    else if (url.pathname === `/api/tokens/${second}`)
      body = { ...identity, mint: second, name: "Forest", image: undefined };
    else if (url.pathname === "/api/coins/trending") body = { coins: [] };
    else if (url.pathname === "/api/checkout/pages") body = undefined;
    else if (url.pathname === "/api/checkout/discovery") body = { mostOpened: [] };
    // The wallet chooser asks whether a dev wallet is set up; this one has none.
    else if (url.pathname === "/api/dev-wallet" && request.method === "GET") body = { address: null };
    else if (url.pathname.startsWith("/api/packs/"))
      body = { items: [{ address: first, name: "Meadow Card" }] };
    // The shelf reads a token's Packs to check a Rip; a tab that switches tokens reads the other one too.
    else if (url.pathname === `/api/tokens/${mint}/packs` || url.pathname === `/api/tokens/${second}/packs`)
      body = {
        token: url.pathname.includes(second)
          ? { ...identity, mint: second, name: "Forest", image: undefined }
          : identity,
        checkedAt: Date.now() - 120000,
        packs,
      };
    else unexpected.push(request.url);
    if (request.method !== "GET") unexpected.push(request.method);
    const held = url.pathname === "/api/packs" ? packsHeld : undefined;
    replies.push(
      (held ?? Promise.resolve())
        .then(() =>
          send("Fetch.fulfillRequest", {
            requestId,
            responseCode:
              (pagesDown && url.pathname === "/api/checkout/pages") ||
              (tokenDown && url.pathname === `/api/tokens/${mint}`)
                ? 503
                : body
                  ? 200
                  : 404,
            responseHeaders: [{ name: "content-type", value: "application/json" }],
            body: Buffer.from(JSON.stringify(body ?? {})).toString("base64"),
          }),
        )
        .catch((error) => ({ error, networkId: params.networkId, cancelled, url: request.url })),
    );
  });
  await send("Page.navigate", { url: base + mintPath(mint, undefined, { ref: "test" }) });
  await expectPage(tab, 'document.body.innerText.includes("Rip · $25")');
  assert.doesNotMatch(await tab.js('document.querySelector(".tk-pack").innerText'), /^\$[\d,.]+$/m);
  if (process.env.SHOT_DIR) {
    await expectPage(
      tab,
      'document.fonts.status==="loaded" && document.querySelector(".selected .pack-face img")?.naturalWidth>0',
    );
    await tab.shot(`${process.env.SHOT_DIR}/${width}.png`);
  }
  return tab;
}
try {
  const tab = await openTab(browser.cdpUrl, "about:blank");
  await tab.send("Page.navigate", { url: `${base}${mintPath(first)}?token=${second}` });
  await expectPage(tab, 'document.body.innerText.includes("Conflicting")');
  await tab.send("Page.navigate", { url: `${base}/?token=${first}&token=${second}` });
  await expectPage(tab, 'document.body.innerText.includes("Conflicting")');
  console.log("PASS conflicting mints");
  for (const [input, problem] of [
    [mintPath("bad"), "not a Solana"],
    [`${mintPath(first)}?network=eth`, "Unsupported network"],
    ["/?token=", "not a Solana"],
  ]) {
    await tab.send("Page.navigate", { url: base + input });
    await expectPage(tab, `document.body.innerText.includes("${problem}")`);
    assert.doesNotMatch((await tab.read()).text, /Rip ·/);
  }
  console.log("PASS invalid and unsupported links");
  const a = await visit(first, 1440, 900);
  const b = await visit(second, 390, 844);
  for (const [t, mint, name] of /** @type {const} */ ([
    [a, first, "River"],
    [b, second, "Forest"],
  ])) {
    await expectPage(t, `document.body.innerText.includes("${name}")`);
    await t.js(`${t.button("Copy link")}.click()`);
    assert.equal(await t.js("window.copied"), base + mintPath(mint));
    assert.doesNotMatch(
      (await t.read()).text,
      /Borrow|Pack Split|Rip again|Pack or Pump|Swap quote expired/i,
    );
    assert.equal(await t.js("document.documentElement.scrollWidth<=innerWidth"), true);
  }
  // Each Pack's mark: the token's logo where it has one, the plain seal (the only filled path) where it has none.
  const seals =
    '[...document.querySelectorAll(".pack-face svg")].map((s) => s.querySelector("image")?.getAttribute("href") ?? s.querySelector("path[fill-rule]")?.getAttribute("d") ?? "none")';
  await expectPage(a, 'document.querySelector(".tk-logo")?.naturalWidth>0');
  const art = await a.js(seals);
  assert.equal(new Set(art).size, 1);
  assert.match(art[0], /^data:image\/png/, "River's Packs wear its logo");
  const fallback = await b.js(seals);
  assert.equal(new Set(fallback).size, 1);
  assert.match(fallback[0], /^M/, "Forest, with no logo, wears the plain seal");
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
      await t.js('document.querySelector(".mint-address").title===location.pathname.split("/")[2]'),
      true,
    );
    assert.equal(
      await t.js('[...document.querySelectorAll(".mint-address code")].filter((c) => c.offsetParent).length'),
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
    assert(contrast >= 4.5, `Header contrast ${contrast}`);
    console.log("PASS minimum header contrast", width, contrast.toFixed(2));
    assert.equal(await t.js("document.documentElement.scrollWidth<=innerWidth"), true);
    await t.js('document.querySelector(".price-filter-open").click()');
    await expectPage(t, 'Boolean(document.querySelector("dialog[open] .price-filter-list"))');
    await t.js(
      '[...document.querySelectorAll("dialog[open] .price-filter-row")].find((b) => b.firstElementChild.textContent === "$50").click()',
    );
    await expectPage(t, 'document.body.innerText.includes("Rip · $50")');
    await expectPage(
      t,
      '!document.querySelector("dialog[open]") && Boolean(document.querySelector(".price-filter-dot"))',
    );
    assert.doesNotMatch(await t.js('document.querySelector(".tk-pack").innerText'), /^\$[\d,.]+$/m);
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
    assert.equal(await t.js('document.querySelector("main a.rip")'), null);
    await t.js('document.querySelector("main button.rip").click()');
    // Rip opens no checkout here: SOL (River's mint) is refused as a sale destination before any wallet is asked for;
    // any other token asks for a wallet in place.
    await expectPage(
      t,
      t === a
        ? 'document.body.innerText.includes("SOL is not offered as a sale destination yet.")'
        : '[...document.querySelectorAll("dialog[open] button")].some((b) => b.textContent.includes("Try with a demo wallet"))',
    );
    assert.equal(await t.js('new URLSearchParams(location.search).get("session")'), null);
    assert.equal(await t.js("location.pathname"), mintPath(t === a ? first : second));
    await expectPage(t, 'document.body.innerText.includes("Rip · $50")');
    console.log(
      "PASS details, reload, pulls and Rip's refusal or wallet request in place",
      await t.js("innerWidth"),
    );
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
    await a.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      mobile: width < 500,
      deviceScaleFactor: 1,
    });
    const { promise, resolve: release } = /** @type {PromiseWithResolvers<void>} */ (Promise.withResolvers());
    packsHeld = promise;
    await a.send("Page.navigate", { url: base + mintPath(first, "pokemon_50", { details: true }) });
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
    // The server draws the wait with a phone's stage room (globals.css, `.pack-stage`); compare once the page has
    // measured its own, as it has by the time a Pack can arrive.
    await expectPage(
      a,
      'document.fonts.status === "loaded" && getComputedStyle(document.querySelector(".sk-token-packs .mint-pack")).getPropertyValue("--stage-top") !== ""',
    );
    await new Promise((resolve) => setTimeout(resolve, 400));
    const waiting = await a.js(parts);
    release();
    packsHeld = undefined;
    await expectPage(
      a,
      'document.body.innerText.includes("Rip · $50") && !document.querySelector(".sk-token-packs")',
    );
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.deepEqual(
      waiting,
      await a.js(parts),
      `the wait for a Pack's screen is laid out differently at ${width}`,
    );
    console.log("PASS a Pack's screen waits in its own layout", width);
  }
  // A token that cannot be read says so and keeps saying so: coming back to the tab asks again without a skeleton.
  tokenDown = true;
  await a.send("Page.reload");
  await expectPage(a, 'Boolean(document.querySelector(".mint-unavailable"))');
  await a.js(`window.blanked = 0;
    new MutationObserver(() => {
      if (document.querySelector(".sk-token-packs") || !document.querySelector(".mint-unavailable")) window.blanked += 1;
    }).observe(document.body, { childList: true, subtree: true })`);
  for (let i = 0; i < 3; i += 1) {
    await a.js('window.dispatchEvent(new Event("visibilitychange"))');
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
  assert.equal(await a.js("window.blanked"), 0, "the refusal gave way to the skeleton on a tab return");
  tokenDown = false;
  await a.js('window.dispatchEvent(new Event("visibilitychange"))');
  await expectPage(a, 'document.body.innerText.includes("Rip · $")');
  console.log("PASS a token that cannot be read keeps its refusal on a tab return, then recovers");
  // Navigation may cancel a read before the fixture reaches Chromium. Require the matching cancellation event.
  for (const result of await Promise.all(replies)) {
    if (!result.error) continue;
    if (!result.cancelled.has(result.networkId) || !result.error.message.includes("Invalid InterceptionId"))
      throw result.error;
    console.log("Confirmed cancelled read", result.url);
  }
  assert.deepEqual(unexpected, []);
  console.log("PASS same ticker in separate tabs, no creator or quote required");
  await ripInPlace();
} finally {
  browser.stop();
}

// Rip in place with a throwaway demo wallet. With no USDC the button says what it is short by and opens nothing. With
// USDC (its balance answered by this script, never funded on chain) the checkout opens on the first Rip, so its session
// is in the address before any approval; the reservation is refused, nothing is signed, and a reload while paid resumes.
async function ripInPlace() {
  const third = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
  const seedBytes = crypto.getRandomValues(new Uint8Array(32));
  const seed = JSON.stringify(Array.from(seedBytes));
  const owner = (await createKeyPairSignerFromPrivateKeyBytes(seedBytes)).address;
  const devnetUsdc = address("Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr");
  const [usdcAccount] = await findAssociatedTokenPda({
    owner,
    mint: devnetUsdc,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  /** The wallet's USDC account as the RPC answers it, holding `amount` base units. */
  /** @param {bigint} amount */
  const usdcAccountData = (amount) => {
    const data = new Uint8Array(165);
    data.set(getAddressEncoder().encode(devnetUsdc), 0);
    data.set(getAddressEncoder().encode(owner), 32);
    new DataView(data.buffer).setBigUint64(64, amount, true);
    data[108] = 1;
    return Buffer.from(data).toString("base64");
  };
  const sessions = new Map();
  /** @type {string[]} */
  const opened = [];
  const identity = { mint: third, network: "mainnet", symbol: "TEST", name: "Third", decimals: 6 };
  const STALE = "This Pack is not on sale.";
  /**
   * @param {import("./cdp.mjs").Tab["send"]} send
   * @param {string} requestId
   * @param {unknown} body
   */
  const answer = (send, requestId, body, status = 200) =>
    send("Fetch.fulfillRequest", {
      requestId,
      responseCode: status,
      // The RPC answer goes to another origin when the page reads devnet straight.
      responseHeaders: [
        { name: "content-type", value: "application/json" },
        { name: "access-control-allow-origin", value: "*" },
      ],
      body: Buffer.from(JSON.stringify(body ?? {})).toString("base64"),
    }).catch(() => undefined);
  /**
   * A phone-sized tab with the demo wallet. `usdc` is what its USDC account holds; `staleFirst` makes the first read of
   * the token's Packs list none (the Pack list not built yet), and the reads after it list them.
   */
  /** @param {string} url */
  const tabWithWallet = async (url, { usdc = 0n, staleFirst = false } = {}) => {
    const tab = await phoneTab(browser, {
      source: `localStorage.setItem("kasor:wallet", "demo"); localStorage.setItem("kasor:demo-wallet", '${seed}');`,
    });
    const { send, on } = tab;
    let reports = 0;
    // The page reads the chain through Kasor's proxy or straight from devnet's RPC, as the build is set.
    await send("Fetch.enable", {
      patterns: [{ urlPattern: "*/api/*" }, { urlPattern: "*api.devnet.solana.com*" }],
    });
    on(({ method, params }) => {
      if (method !== "Fetch.requestPaused") return;
      const { requestId, request } = params;
      const url = new URL(request.url);
      const path = url.pathname;
      if (path === "/api/rpc" || url.host === "api.devnet.solana.com") {
        const call = request.postData ? JSON.parse(request.postData) : undefined;
        if (usdc > 0n && call?.method === "getAccountInfo" && call.params?.[0] === usdcAccount)
          return answer(send, requestId, {
            jsonrpc: "2.0",
            id: call.id,
            result: {
              context: { slot: 1 },
              value: {
                data: [usdcAccountData(usdc), "base64"],
                executable: false,
                lamports: 2039280,
                owner: TOKEN_PROGRAM_ADDRESS,
                rentEpoch: 0,
                space: 165,
              },
            },
          });
        // Every other read goes to devnet itself: the throwaway wallet holds nothing there.
        return send("Fetch.continueRequest", { requestId }).catch(() => undefined);
      }
      if (path === "/api/packs") return answer(send, requestId, { packs });
      if (path === `/api/tokens/${third}`) return answer(send, requestId, identity);
      if (path === `/api/tokens/${third}/packs`) {
        const stale = staleFirst && reports++ === 0;
        return answer(send, requestId, {
          token: identity,
          checkedAt: Date.now(),
          swapsLive: false,
          packs: stale ? [] : packs.map((p) => ({ ...p, franchise: "Pokémon" })),
        });
      }
      // The reservation is refused, so no payment is ever built or signed.
      if (path === "/api/cc/generatePack") return answer(send, requestId, { code: "PRICE_CHANGED" }, 409);
      if (path === "/api/checkout/sessions" && request.method === "POST") {
        const { wallet } = JSON.parse(request.postData);
        const id = crypto.randomUUID().replaceAll("-", "");
        const session = {
          id,
          kind: "public",
          state: "opened",
          wallet,
          destination: third,
          source: "direct",
          packs: packs.map((p) => p.code),
        };
        sessions.set(id, session);
        opened.push(id);
        return answer(send, requestId, { session, secret: `secret-${id}` });
      }
      const session = sessions.get(path.split("/")[4]);
      if (path.startsWith("/api/checkout/sessions/") && session) return answer(send, requestId, { session });
      return answer(send, requestId, {}, 404);
    });
    await send("Page.navigate", { url: base + url });
    return tab;
  };
  /** @param {import("./cdp.mjs").Tab} tab */
  const query = (tab) => tab.js("Object.fromEntries(new URLSearchParams(location.search))");
  const funded = { usdc: 100_000_000n };
  // The remembered demo wallet reconnects after the page draws: until then Rip opens Connect.
  const connected = 'document.querySelector("header")?.innerText.includes("…")';
  const ready = `${connected} && document.querySelector("main button.rip")?.innerText.includes("Rip · $25")`;
  const shelf = mintPath(third, "pokemon_25");

  // Ben's case on devnet: short of the price, Rip says by how much, is off, and opens nothing.
  const short = await tabWithWallet(mintPath(third, "pokemon_50"));
  await expectPage(
    short,
    `${connected} && document.querySelector("main button.rip")?.innerText === "Need $50 more"`,
  );
  assert.equal(await short.js('document.querySelector("main button.rip").disabled'), true);
  assert.match((await short.read()).text, /This pack costs \$50\. Your balance is \$0\./);
  await short.js('document.querySelector("main button.rip").click()');
  await new Promise((resolve) => setTimeout(resolve, 1000));
  assert.equal(opened.length, 0, "a short wallet opened a checkout");
  assert.equal((await query(short)).session, undefined);
  await short.close();
  console.log("PASS a wallet short of the price reads the shortfall on Rip and starts nothing");

  const a = await tabWithWallet(shelf, funded);
  await expectPage(a, ready);
  assert.equal((await query(a)).session, undefined);
  await a.js('document.querySelector("main button.rip").click()');
  await expectPage(a, 'document.body.innerText.includes("price has changed")');
  assert.equal(await a.js("location.pathname"), mintPath(third));
  assert.equal(opened.length, 1);
  assert.deepEqual(await query(a), { pack: "pokemon_25", session: opened[0] });
  await a.js('document.querySelector("main button.rip").click()');
  await expectPage(a, 'document.body.innerText.includes("price has changed")');
  assert.equal(opened.length, 1, "a second Rip reuses the checkout");
  console.log("PASS Rip opens one checkout in the address and keeps the path", opened[0]);

  const b = await tabWithWallet(shelf, funded);
  await expectPage(b, ready);
  assert.equal((await query(b)).session, undefined);
  await b.js('document.querySelector("main button.rip").click()');
  await expectPage(b, "new URLSearchParams(location.search).get('session')");
  assert.equal(opened.length, 2);
  assert.equal((await query(b)).session, opened[1]);
  assert.equal((await query(a)).session, opened[0]);
  assert.notEqual(opened[0], opened[1]);
  console.log("PASS two token tabs hold separate checkouts");

  // A duplicated tab copies the address: the tab that shows the checkout keeps it, the copy opens its own.
  const c = await tabWithWallet(mintPath(third, "pokemon_25", { session: opened[0] }), funded);
  await expectPage(c, `${ready} && !new URLSearchParams(location.search).get("session")`);
  await c.js('document.querySelector("main button.rip").click()');
  await expectPage(c, "new URLSearchParams(location.search).get('session')");
  assert.equal(opened.length, 3);
  assert.equal((await query(c)).session, opened[2]);
  assert.equal((await query(a)).session, opened[0]);
  await c.close();
  console.log("PASS a duplicated tab lets go of the checkout and opens its own");

  // The token's own report lists no Pack: a Rip reads the Pack list and the wallet, never that report, and rips.
  const d = await tabWithWallet(shelf, { ...funded, staleFirst: true });
  await expectPage(d, ready);
  await d.js(`window.sawStale = false;
    new MutationObserver(() => {
      if (document.body.innerText.includes(${JSON.stringify(STALE)})) window.sawStale = true;
    }).observe(document.body, { childList: true, subtree: true, characterData: true })`);
  await d.js('document.querySelector("main button.rip").click()');
  await expectPage(d, "new URLSearchParams(location.search).get('session')");
  assert.equal(opened.length, 4);
  assert.equal(await d.js("window.sawStale"), false, "the stale refusal was shown to the Player");
  await d.close();
  console.log("PASS a Rip opens its checkout whatever the token's report says");

  const paid = sessions.get(opened[0]);
  sessions.set(opened[0], {
    ...paid,
    state: "paid",
    pack: { code: "pokemon_25", price: "25000000", signature: null },
  });
  // The Player watches the wait: a tab in the background asks for its checkout only when it comes back.
  await a.send("Page.bringToFront");
  await a.send("Page.reload");
  // The rip's wait stands over the token page itself: the page under it is inert, the address keeps the checkout.
  await expectPage(
    a,
    `location.pathname === "${mintPath(third)}" && Boolean(document.querySelector(".rip-page[inert]"))`,
  );
  assert.equal((await query(a)).session, opened[0]);
  assert.equal(opened.length, 4, "a reload opens no checkout");
  console.log("PASS reload while paid waits for the same Purchase on the token page");

  const card = {
    address: "Card1111111111111111111111111111111111111111",
    name: "Glimmer Otter PSA 9",
    imageUrl: null,
  };
  sessions.set(opened[0], { ...sessions.get(opened[0]), state: "revealed", card });
  await expectPage(a, `location.pathname === "/cards/${card.address}"`);
  assert.equal((await query(a)).session, opened[0]);
  assert.equal(opened.length, 4, "the landing opens no checkout");
  console.log("PASS the waited-for Pack lands on its Card's screen with the checkout");

  const old = await tabWithWallet(`/tokens/${third}/buy/pokemon_50?from=mint`, funded);
  await expectPage(
    old,
    `location.pathname === "${mintPath(third)}" && new URLSearchParams(location.search).get("pack") === "pokemon_50"`,
  );
  assert.equal((await query(old)).token, undefined);
  await old.close();
  console.log("PASS an old checkout link opens the token page with its Pack chosen");
}
