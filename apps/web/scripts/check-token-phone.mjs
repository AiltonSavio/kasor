// @ts-check
// A token's page on a phone: the one-row token bar, the Pack's size, Rip on screen, and a Pack's own screen with no bar.
// Fixture pages only: no wallet, no transaction.
//   BASE_URL=http://localhost:<port> [SHOT_DIR=<folder>] node scripts/check-token-phone.mjs

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mintPath } from "../src/lib/routes.ts";
import { openTab, phoneTab, STORIES_SEEN, startChromium } from "./cdp.mjs";

const base = process.env.BASE_URL;
if (!base) throw new Error("BASE_URL is required, for example http://localhost:3111");
const shots = process.env.SHOT_DIR;
const SHELF = "/dev/token-page/logo-orange";
const PACK = `${SHELF}?pack=onepiece_50&details=1`;
const MINT = "6fDFCq5NNN34ResinV9wHzWPSTnCpDzv5CfduNmZLd3g";
/** The least the Pack stands tall, in CSS pixels: [the shelf, its own screen]. The shelf was 238 and 124 before. */
const LEAST = { "390x844": [286, 397], "390x683": [190, 260], "360x640": [160, 225] };

const chromium = await startChromium({ name: "token-phone" });
let passed = 0;
/** @param {string} words */
const pass = (words) => {
  passed += 1;
  console.log("PASS", words);
};
const boxes = `(() => {
  const box = (selector) => {
    const el = document.querySelector(selector);
    if (!el || !el.getClientRects().length) return null;
    const r = el.getBoundingClientRect();
    // Clipped to a pixel: kept for a screen reader, not drawn.
    if (r.width <= 1) return null;
    return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) };
  };
  return {
    bar: box(".tk-token"), logo: box(".tk-token .tk-logo"), name: box(".tk-name bdi"), chain: box(".mint-chain"),
    address: box(".mint-address"), link: box(".tk-share .btn"),
    words: [...document.querySelectorAll(".mint-address code, .tk-share span")].filter((el) => el.getBoundingClientRect().width > 2).map((el) => el.textContent),
    names: [...document.querySelectorAll(".mint-side button")].map((b) => b.getAttribute("aria-label") ?? b.textContent.trim()),
    pack: box(".carousel .selected .pack-face") ?? box(".pack-page-art .pack-face"),
    title: box(".pack-title"), facts: box(".pack-facts"), rip: box("main .rip"),
    back: box(".mint-pack a.back-arrow"), mark: box(".pack-page-mark .tk-logo"),
    floor: innerHeight - parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--tab-h") || "0"),
    wide: document.documentElement.scrollWidth > innerWidth,
    text: document.querySelector("main").innerText,
  };
})()`;

const { packs } = JSON.parse(
  readFileSync(new URL("../test/fixtures/home/packs.json", import.meta.url), "utf8"),
);

/**
 * The real token page with its reads answered here and the token's own read held back: what the wait draws, then what
 * the loaded page draws, each part's top and height. `parts` names them by selector.
 */
/**
 * @param {string} path
 * @param {number} width
 * @param {number} height
 * @param {Record<string,string>} parts
 */
async function waitThenLoaded(path, width, height, parts) {
  const tab = await openTab(chromium.cdpUrl, "about:blank");
  const { send, on } = tab;
  await send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    mobile: width < 500,
    deviceScaleFactor: 1,
  });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });
  await send("Fetch.enable", { patterns: [{ urlPattern: "*/api/*" }] });
  const { promise: held, resolve: release } = /** @type {PromiseWithResolvers<void>} */ (
    Promise.withResolvers()
  );
  const identity = { network: "mainnet", mint: MINT, name: "Moonfrog", symbol: "FROG", decimals: 6 };
  on(({ method, params }) => {
    if (method !== "Fetch.requestPaused") return;
    const { pathname } = new URL(params.request.url);
    const body =
      pathname === "/api/packs"
        ? { packs }
        : pathname === `/api/tokens/${MINT}`
          ? identity
          : pathname === `/api/tokens/${MINT}/packs`
            ? { token: identity, checkedAt: Date.now(), swapsLive: false, packs: [] }
            : undefined;
    void (pathname === `/api/tokens/${MINT}` ? held : Promise.resolve())
      .then(() =>
        send("Fetch.fulfillRequest", {
          requestId: params.requestId,
          responseCode: body ? 200 : 404,
          responseHeaders: [{ name: "content-type", value: "application/json" }],
          body: Buffer.from(JSON.stringify(body ?? {})).toString("base64"),
        }),
      )
      .catch(() => undefined);
  });
  const read = `(() => Object.fromEntries(${JSON.stringify(Object.entries(parts))}.map(([name, selector]) => {
    const el = document.querySelector(selector);
    if (!el || !el.getClientRects().length) return [name, null];
    const r = el.getBoundingClientRect();
    if (r.width <= 1) return [name, null];
    return [name, { top: Math.round(r.top + scrollY), height: Math.round(r.height) }];
  })))()`;
  await send("Page.navigate", { url: base + path });
  // A Pack's screen sizes its stage once the page has measured it; the server's first drawing is exact at 390x844 only.
  const measured =
    'document.querySelector(".sk-token-packs") && (!document.querySelector(".sk-token-packs .mint-pack") || document.querySelector(".mint-pack").style.getPropertyValue("--stage-top"))';
  assert(await tab.waitFor(measured, 90_000), "no wait was drawn");
  await new Promise((resolve) => setTimeout(resolve, 600));
  const waiting = await tab.js(read);
  release();
  assert(
    await tab.waitFor(
      'Boolean(document.querySelector("main .rip")) && !document.querySelector(".sk-token-packs")',
      60_000,
    ),
    "the token page never loaded",
  );
  await new Promise((resolve) => setTimeout(resolve, 600));
  const loaded = await tab.js(read);
  await tab.close();
  return { waiting, loaded };
}

/** Fails when a part stands more than a pixel (a text line's rounding) from where the wait drew it. */
/** @typedef {Record<string,{top:number,height:number}|null>} Positions */
/**
 * @param {Positions} waiting
 * @param {Positions} loaded
 * @param {string} where
 */
function samePlaces(waiting, loaded, where) {
  assert.deepEqual(Object.keys(waiting), Object.keys(loaded));
  for (const [part, was] of Object.entries(waiting)) {
    const now = loaded[part];
    assert.equal(
      was === null,
      now === null,
      `${part} is ${now ? "only on the loaded page" : "only in the wait"}, ${where}`,
    );
    if (!was) continue;
    assert(now, `Missing ${part} on the loaded page, ${where}`);
    assert(
      Math.abs(was.top - now.top) <= 1 && Math.abs(was.height - now.height) <= 1,
      `${part} moves from ${JSON.stringify(was)} to ${JSON.stringify(now)}, ${where}`,
    );
  }
}

/**
 * @param {string} path
 * @param {number} width
 * @param {number} height
 */
async function open(path, width, height) {
  const tab = await openTab(chromium.cdpUrl, "about:blank");
  await tab.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    mobile: width < 500,
    deviceScaleFactor: 1,
  });
  await tab.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `${STORIES_SEEN} Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text) => { window.copied = text; } } });`,
  });
  await tab.send("Page.navigate", { url: base + path });
  const drawn =
    'document.querySelector("main .rip") && document.fonts.status === "loaded" && [...document.querySelectorAll(".pack-face img")].some((i) => i.naturalWidth > 0)';
  assert(await tab.waitFor(drawn, 90_000), `${path} was not drawn at ${width}x${height}`);
  // The carousel settles and the stage measures its room.
  await new Promise((resolve) => setTimeout(resolve, 1200));
  return tab;
}

try {
  for (const [size, [leastShelf, leastOwn]] of Object.entries(LEAST)) {
    const [width, height] = size.split("x").map(Number);
    const shelf = await open(SHELF, width, height);
    const s = JSON.parse(JSON.stringify(await shelf.js(boxes)));
    if (shots) await shelf.shot(`${shots}/token-${size}.png`);
    assert(s.bar.height <= 58, `the token bar is ${s.bar.height}px tall at ${size}`);
    for (const part of ["logo", "name", "chain", "address", "link"]) {
      assert(s[part], `the bar shows no ${part} at ${size}`);
      assert(
        s[part].top >= s.bar.top && s[part].bottom <= s.bar.bottom,
        `${part} leaves the bar's row at ${size}`,
      );
    }
    assert(s.logo.right <= s.name.left && s.name.right <= s.chain.left && s.chain.right <= s.address.left);
    assert(s.address.right <= s.link.left, "the two copy icons overlap");
    assert(s.logo.width <= 40, "the logo is not small");
    assert.deepEqual(s.words, [], `the bar still shows words beside its icons at ${size}`);
    assert.deepEqual(s.names, [`Copy address ${MINT}`, "Copy link"]);
    for (const part of ["address", "link"])
      assert(
        s[part].width >= 44 && s[part].height >= 44,
        `${part} is a ${s[part].width}x${s[part].height} target`,
      );
    pass(`one-row token bar, ${s.bar.height}px tall, two named 44px icons, ${size}`);

    assert(
      s.pack.height >= leastShelf,
      `the Pack is ${s.pack.height}px tall on the shelf at ${size}, under ${leastShelf}`,
    );
    assert(Math.abs(s.pack.width / s.pack.height - 0.6) < 0.01, "the Pack lost its proportions");
    assert(s.title.top >= 0 && s.title.bottom <= s.rip.top, "the Pack's name is not above Rip");
    assert(s.rip.bottom <= s.floor, `Rip ends at ${s.rip.bottom}, under the tab bar at ${s.floor}, ${size}`);
    assert.equal(s.wide, false, "the page scrolls sideways");
    pass(
      `shelf Pack ${s.pack.width}x${s.pack.height}, its name and Rip on screen (Rip ends ${s.rip.bottom} of ${s.floor}), ${size}`,
    );

    for (const [button, copied, icon] of [
      [".mint-address", MINT, ".mint-address svg"],
      [".tk-share .btn", base + mintPath(MINT), ".tk-share svg"],
    ]) {
      const before = await shelf.js(`document.querySelector("${icon}").innerHTML`);
      await shelf.js(`document.querySelector("${button}").click()`);
      assert(
        await shelf.waitFor(
          `document.querySelector("${icon}").innerHTML !== ${JSON.stringify(before)}`,
          2000,
        ),
      );
      assert.equal(await shelf.js("window.copied"), copied);
      const after = JSON.parse(JSON.stringify(await shelf.js(boxes)));
      // The Pack itself bobs on the stage, so its name and Rip stand for the page under the bar.
      for (const part of ["bar", "logo", "name", "chain", "address", "link", "title", "rip"])
        assert.deepEqual(after[part], s[part], `${part} moved when ${button} said Copied at ${size}`);
      assert(
        await shelf.waitFor(
          `document.querySelector("${icon}").innerHTML === ${JSON.stringify(before)}`,
          4000,
        ),
        `${button} never offered the copy again`,
      );
    }
    pass(`both icons confirm a copy for a moment and nothing moves, ${size}`);
    await shelf.close();

    const own = await open(PACK, width, height);
    const p = JSON.parse(JSON.stringify(await own.js(boxes)));
    if (shots) await own.shot(`${shots}/pack-${size}.png`);
    assert.equal(p.bar, null, "a Pack's own screen still shows the token bar");
    assert(p.back && p.mark, "no back arrow with the token's logo");
    assert(p.mark.left >= p.back.right - 12 && p.mark.top >= p.back.top && p.mark.bottom <= p.back.bottom);
    assert(p.mark.width <= 30, "the back row's logo is not small");
    assert.doesNotMatch(p.text, /See what's inside/);
    assert.equal(await own.js('document.querySelectorAll("h1").length'), 1, "a Pack's screen has no one h1");
    assert.equal(
      await own.js(
        'document.querySelectorAll(".tk-token button").length && [...document.querySelectorAll(".tk-token button")].some((b) => b.getClientRects().length)',
      ),
      false,
      "the put-away bar still takes focus",
    );
    assert(
      p.pack.top - p.facts.bottom >= 24,
      `only ${p.pack.top - p.facts.bottom}px between the value line and the Pack`,
    );
    assert(
      p.pack.height >= leastOwn,
      `the Pack is ${p.pack.height}px tall on its own screen at ${size}, under ${leastOwn}`,
    );
    assert(p.pack.height > s.pack.height, "the Pack is no larger on its own screen than on the shelf");
    assert(Math.abs(p.pack.width / p.pack.height - 0.6) < 0.01, "the Pack lost its proportions");
    assert(p.pack.bottom <= p.rip.top, "the Pack runs under Rip");
    assert(p.rip.bottom <= p.floor, "Rip is under the tab bar");
    assert.equal(p.wide, false, "the Pack's screen scrolls sideways");
    pass(
      `a Pack's own screen: no token bar, logo by the back arrow, Pack ${p.pack.width}x${p.pack.height}, ${p.pack.top - p.facts.bottom}px under its value line, ${size}`,
    );
    await own.close();
  }

  // The wait keeps every part's place: nothing moves when the token and its Packs arrive.
  for (const [width, height] of [
    [390, 844],
    [360, 640],
    [1440, 900],
  ]) {
    const shelf = await waitThenLoaded(mintPath(MINT), width, height, {
      bar: ".tk-token",
      chips: ".chips-row",
      stage: ".carousel",
      title: ".pack-title",
      rip: "main .rip, main .sk-btn",
    });
    samePlaces(shelf.waiting, shelf.loaded, `the shelf at ${width}x${height}`);
    const own = await waitThenLoaded(mintPath(MINT, packs[0].code, { details: true }), width, height, {
      bar: ".tk-token",
      back: ".mint-pack .back-arrow",
      title: ".mint-pack .pack-title",
      facts: ".mint-pack .pack-facts",
      stage: ".mint-pack .pack-stage",
      art: ".mint-pack .pack-page-art",
      rip: ".rip-bar .rip, .rip-bar .sk-btn",
    });
    samePlaces(own.waiting, own.loaded, `a Pack's screen at ${width}x${height}`);
    assert.equal(own.loaded.bar === null, width <= 800);
    pass(`the wait for the shelf and for a Pack's screen keeps every part's place, ${width}x${height}`);
  }

  // A creator's page, as the studio's phone preview frames it: the link icons stand in the same row, after the
  // network's mark, and the row is no taller.
  {
    const studio = await phoneTab(chromium);
    await studio.send("Page.navigate", { url: `${base}/dev/screens/studio-sheet` });
    const page = 'document.querySelector(".studio-device iframe")?.contentDocument';
    assert(
      await studio.waitFor(
        `${page}?.querySelector(".mint-store .token-links a") && document.fonts.status === "loaded"`,
        90_000,
      ),
      "the studio's page shows no link icons",
    );
    await new Promise((resolve) => setTimeout(resolve, 800));
    const row = await studio.js(`(() => {
      const doc = ${page};
      const box = (el) => {
        const r = el.getBoundingClientRect();
        return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) };
      };
      const bar = doc.querySelector(".mint-store .tk-token");
      const one = (selector) => box(bar.querySelector(selector));
      const name = bar.querySelector(".tk-name bdi");
      return {
        width: doc.documentElement.clientWidth,
        bar: box(bar), name: box(name), chain: one(".mint-chain"), address: one(".mint-address"), link: one(".tk-share .btn"),
        links: [...bar.querySelectorAll(".token-links a")].map(box),
        whole: name.scrollWidth <= name.clientWidth + 1,
      };
    })()`);
    if (shots) await studio.shot(`${shots}/links-studio.png`);
    assert(row.width <= 800, `the studio's phone preview is ${row.width}px wide: not a phone`);
    assert.equal(row.links.length, 3);
    assert(
      row.bar.bottom - row.bar.top <= 58,
      `the bar with link icons is ${row.bar.bottom - row.bar.top}px tall`,
    );
    const inOrder = [row.name, row.chain, ...row.links, row.address, row.link];
    for (const [i, part] of inOrder.entries()) {
      assert(
        part.top >= row.bar.top && part.bottom <= row.bar.bottom,
        `part ${i} leaves the bar's row with link icons`,
      );
      if (i) assert(inOrder[i - 1].right <= part.left, `part ${i} of the row overlaps the one before it`);
    }
    assert(row.link.right <= row.bar.right, "the copy icons run past the bar");
    assert(row.whole, "BONK is cut short beside three link icons");
    await studio.close();
    pass(`a creator's three link icons stand in the one row after the network's mark, ${row.width}px wide`);
  }

  const desk = await open(SHELF, 1440, 900);
  const d = JSON.parse(JSON.stringify(await desk.js(boxes)));
  assert.deepEqual(d.words, [MINT, "Copy link"], "the desktop bar lost its address or Copy link's words");
  assert(d.bar.height >= 80 && d.logo.width === 56, "the desktop bar changed size");
  await desk.close();
  const deskPack = await open(PACK, 1440, 900);
  const dp = JSON.parse(JSON.stringify(await deskPack.js(boxes)));
  assert(
    dp.bar && dp.mark === null,
    "the desktop Pack screen lost its token bar or gained the back row's logo",
  );
  await deskPack.close();
  pass("desktop keeps the full token bar on both screens");
  console.log(`${passed} checks passed`);
} finally {
  await chromium.stop();
}
