// @ts-check
// The stage behind a Card and behind a Pack is whole in the first frame that draws it, on a cold browser cache.
// The treasury's picture is held back: until it is in, the stage is the page's dark, never a tint or another picture.
// A vault stage asks for exactly the pictures it draws, with the page, in the size its window gets.
// Fixture pages only: no wallet, no transaction.
//   BASE_URL=http://localhost:<port> [SHOT_DIR=<folder>] node scripts/check-stage-first-paint.mjs
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import sharp from "sharp";
import { openTab, STORIES_SEEN, sleep, startChromium } from "./cdp.mjs";

const base = process.env.BASE_URL;
if (!base) throw new Error("BASE_URL is required, for example http://localhost:3111");
const shots = process.env.SHOT_DIR;
const TREASURY = "/vault/treasury-stage.webp";
const SIZES = [
  [390, 844],
  [1440, 900],
];
const CARDS = ["/dev/screens/owned", "/dev/screens/held"];
const VAULTS = ["/dev/token-page/logo-orange", "/dev/token-page/logo-orange?pack=onepiece_50&details=1"];
/** A Card's own address is not needed: the server draws the screen's frame, and its picture's link, before it reads one. */
const CARD_ROUTE = "/cards/11111111111111111111111111111111";

const chromium = await startChromium({ name: "stage-first-paint" });
let passed = 0;
/** @param {string} words */
const pass = (words) => {
  passed += 1;
  console.log("PASS", words);
};
/** @param {string} url */
const art = (url) => /\/(vault|rip)\/.+\.(webp|png)/.test(url);
/** @param {string} url */
const local = (url) => new URL(url).pathname;

/**
 * @param {string} path
 * @param {number[]} size
 * @param {{hold?:string}} [options]
 */
async function open(path, [width, height], { hold } = {}) {
  const tab = await openTab(chromium.cdpUrl, "about:blank");
  await tab.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: width < 800,
  });
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });
  await tab.send("Network.enable");
  await tab.send("Network.setCacheDisabled", { cacheDisabled: true });
  /** @type {string[]} */
  const asked = [];
  /** @type {string[]} */
  const held = [];
  tab.on((m) => {
    if (m.method === "Network.requestWillBeSent" && art(m.params.request.url))
      asked.push(local(m.params.request.url));
    if (m.method === "Fetch.requestPaused") held.push(m.params.requestId);
  });
  if (hold) await tab.send("Fetch.enable", { patterns: [{ urlPattern: `*${hold}` }] });
  await tab.send("Page.navigate", { url: base + path });
  const release = async () => {
    for (const requestId of held.splice(0)) await tab.send("Fetch.continueRequest", { requestId });
    await tab.send("Fetch.disable");
  };
  return { tab, asked, held, release };
}

/** The pictures the server's answer for a page asks the browser to fetch at once (its Link header), each with its window. */
/** @param {string} path */
async function askedAhead(path) {
  const header = (await fetch(base + path)).headers.get("link") ?? "";
  return header
    .split(/,\s*(?=<)/)
    .filter((l) => /rel="?preload/.test(l) && /as="?image/.test(l))
    .map((l) => ({
      href: l.match(/^<([^>]+)>/)?.[1],
      media: l.match(/media="([^"]*)"/)?.[1],
      words: l.trim(),
    }));
}

/** How bright the stage is beside the Card, where nothing but the stage is drawn: the brightest channel's mean and peak. */
/**
 * @param {import("./cdp.mjs").Tab} tab
 * @param {string} name
 */
async function stageLight(tab, name) {
  const box = await tab.js(`(() => {
    const stage = document.querySelector(".treasury").getBoundingClientRect();
    const slab = document.querySelector(".treasury > :is(.card-zoom, .inspect-slab, .glow-slab, .sold-stage)").getBoundingClientRect();
    return { left: Math.ceil(stage.left) + 2, top: Math.ceil(Math.max(stage.top, 0) + stage.height * 0.3), width: Math.min(28, Math.floor(slab.left - stage.left) - 6), height: Math.floor(stage.height * 0.4) };
  })()`);
  assert.ok(box.width >= 12, `the stage shows beside the Card (${JSON.stringify(box)})`);
  const { data } = await tab.send("Page.captureScreenshot", { format: "png" });
  const png = Buffer.from(data, "base64");
  if (shots) writeFileSync(`${shots}/${name}.png`, png);
  // stats() reads the file as given, so the strip is cut out first
  const strip = await sharp(png).extract(box).removeAlpha().png().toBuffer();
  const { channels } = await sharp(strip).stats();
  return { mean: Math.max(...channels.map((c) => c.mean)), peak: Math.max(...channels.map((c) => c.max)) };
}

try {
  const wait = await (await fetch(base + CARD_ROUTE)).text();
  assert.match(wait, /class="card-page-slab treasury"/, "the server draws a Card's wait in the treasury");
  assert.doesNotMatch(wait, /class="floor"/, "a Card's wait draws no other stage under the Card");
  pass("a Card's wait, as the server draws it, stands in the treasury and draws no other stage");
  const link = (await askedAhead(CARD_ROUTE)).find((l) => l.href === TREASURY);
  assert.ok(link, "the server's answer for a Card asks for the treasury's picture");
  pass(`a Card's page asks for the treasury's picture with the page (${link.words})`);

  for (const size of SIZES) {
    for (const path of CARDS) {
      const at = `${path} at ${size.join("x")}`;
      const { tab, asked, held, release } = await open(path, size, { hold: TREASURY });
      assert.ok(
        await tab.waitFor(
          `!!document.querySelector(".treasury > :is(.card-zoom, .inspect-slab, .glow-slab, .sold-stage)")`,
          90_000,
        ),
        `${at}: the Card's stage is drawn`,
      );
      assert.ok(await tab.waitFor(`document.fonts.status === "loaded"`), `${at}: fonts`);
      await sleep(800);
      assert.equal(held.length, 1, `${at}: the treasury's picture is asked for once (${asked.join(", ")})`);
      const before = await stageLight(tab, `card-${path.split("/").pop()}-${size[0]}-waiting`);
      assert.ok(
        before.peak < 40,
        `${at}: with its picture still on the way the stage is dark, not a tint (${JSON.stringify(before)})`,
      );
      await release();
      let after = before;
      for (let i = 0; i < 50 && after.peak < 90; i++) {
        await sleep(200);
        after = await stageLight(tab, `card-${path.split("/").pop()}-${size[0]}`);
      }
      assert.ok(
        after.peak >= 90,
        `${at}: the treasury is drawn once its picture is in (${JSON.stringify(after)})`,
      );
      assert.deepEqual(
        asked.filter((a) => !a.startsWith("/vault/treasury-stage")),
        [],
        `${at}: no other stage picture is asked for`,
      );
      pass(
        `${at}: dark while the picture is on the way (peak ${before.peak}), the treasury after (peak ${after.peak}), one picture asked for`,
      );
      await tab.close();
    }

    for (const path of VAULTS) {
      const at = `${path} at ${size.join("x")}`;
      const { tab, asked } = await open(path, size);
      assert.ok(
        await tab.waitFor(`!!document.querySelector(".vault-stage .pack-face")`, 90_000),
        `${at}: the stage and its Pack are drawn`,
      );
      await sleep(1500);
      const seen = await tab.js(`(() => {
        const urls = (value) => [...value.matchAll(/url\\("([^"]+)"\\)/g)].map((m) => new URL(m[1]).pathname).filter((p) => p.startsWith("/vault/") || p.startsWith("/rip/"));
        const drawn = new Set();
        for (const el of document.querySelectorAll(".vault-stage, .vault-stage *")) {
          if (!el.getClientRects().length) continue;
          for (const pseudo of [null, "::before", "::after"]) {
            const style = getComputedStyle(el, pseudo);
            if (pseudo && (style.content === "none" || style.display === "none")) continue;
            for (const u of urls(style.backgroundImage)) drawn.add(u);
          }
        }
        const links = [...document.querySelectorAll('link[rel="preload"][as="image"]')].map((l) => ({ href: new URL(l.href).pathname, media: l.media }));
        const preloaded = [...${JSON.stringify(await askedAhead(path))}, ...links].filter((l) => !l.media || matchMedia(l.media).matches).map((l) => l.href).filter((p) => p.startsWith("/vault/") || p.startsWith("/rip/"));
        return { drawn: [...drawn].sort(), preloaded: [...new Set(preloaded)].sort() };
      })()`);
      assert.ok(seen.drawn.length > 0, `${at}: the stage draws its pictures`);
      assert.deepEqual(
        seen.preloaded,
        seen.drawn,
        `${at}: the page asks ahead for exactly the pictures its stage draws`,
      );
      assert.deepEqual([...new Set(asked)].sort(), seen.drawn, `${at}: no other stage picture is fetched`);
      pass(`${at}: asks ahead for exactly what its stage draws (${seen.drawn.join(", ")})`);
      await tab.close();
    }
  }
  console.log(`${passed} checks passed`);
} finally {
  await chromium.stop();
}
