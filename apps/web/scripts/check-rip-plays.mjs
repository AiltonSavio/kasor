// @ts-check
// BASE_URL=<dev server> [LOGO_URL=<a token logo on a host that refuses a canvas its pixels>] [CHROMIUM=<command>]
//   [VIEWPORT=1440x900] [SHOT_DIR=<folder>] node scripts/check-rip-plays.mjs
// The opening scene on the dev rip screen (`/dev/rip3d`, a development server: it publishes the scene), three rips:
// 1. A token's Pack whose logo host sends no CORS headers (the default LOGO_URL, CoinGecko's GeckoTerminal host): the
//    logo must be in the disc of the 3D Pack's own texture before the tear and in the circle on the Card's back, read
//    pixel by pixel against the logo itself, and the rip must pass through every phase with its details shown.
// 2. The Player tears first, the Card's screen is ready next and the Card's art and facts come last: the Pack must hold
//    and then play the burst and the details, never hand over without them.
// 3. Reduced motion keeps its own path: no 3D scene, the Open button, then the Card.
// It needs the network for the logo. Software WebGL plays the same phases; CHROMIUM picks a GPU browser.
import assert from "node:assert/strict";
import { join } from "node:path";
import { openTab, reporter, requireBaseUrl, sleep, startChromium } from "./cdp.mjs";

const origin = new URL(requireBaseUrl(process.env.BASE_URL)).origin;
const LOGO = process.env.LOGO_URL ?? "https://assets.geckoterminal.com/c0b9v4orkkxk9qwoc628cgk4b8cj";
const [width, height] = (process.env.VIEWPORT ?? "1440x900").split("x").map(Number);
const SHOT_DIR = process.env.SHOT_DIR;
const PHASES = ["torn", "wind", "burst", "rise", "details", "flip", "done"];
/** The most a disc may differ from the logo, as the mean distance of a pixel's channels out of 255. An empty disc is past 60. */
const LOGO_MATCH = 30;

const allowed = await fetch(LOGO, { headers: { origin } }).then((r) =>
  r.headers.get("access-control-allow-origin"),
);
assert.equal(
  allowed,
  null,
  `${LOGO} lets a page read its pixels: pick a logo on a host that refuses, or this proves nothing`,
);

// Runs before the page's own code: each phase the scene enters, the modes it was in and the details it showed.
const WATCH = `(() => {
  const seen = (window.__rip = { phases: [], modes: [], details: [], scenes: 0 });
  const frame = () => {
    const el = document.querySelector(".rip3d");
    if (el) {
      const phase = el.dataset.phase;
      if (phase && seen.phases.at(-1) !== phase) seen.phases.push(phase);
      if (seen.modes.at(-1) !== el.dataset.mode) seen.modes.push(el.dataset.mode);
      for (const d of el.querySelectorAll(".rip3d-detail:not([hidden]) .rip3d-detail-label"))
        if (!seen.details.includes(d.textContent)) seen.details.push(d.textContent);
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
})();`;

// How far the disc at (cx, cy, r) of `picture` (fractions of its width) is from the logo, over the disc's middle.
const DISC = `async (picture, cx, cy, r) => {
  const logo = new Image();
  logo.src = "/api/card-image?url=" + encodeURIComponent(${JSON.stringify(LOGO)});
  await logo.decode();
  const side = Math.min(logo.naturalWidth, logo.naturalHeight);
  const read = (draw) => {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d", { willReadFrequently: true });
    draw(g);
    return g.getImageData(16, 16, 32, 32).data;
  };
  const want = read((g) => g.drawImage(logo, (logo.naturalWidth - side) / 2, (logo.naturalHeight - side) / 2, side, side, 0, 0, 64, 64));
  const w = picture.naturalWidth ?? picture.width;
  const got = read((g) => g.drawImage(picture, (cx - r) * w, (cy - r) * w, 2 * r * w, 2 * r * w, 0, 0, 64, 64));
  let sum = 0;
  for (let i = 0; i < want.length; i += 4) sum += Math.abs(want[i] - got[i]) + Math.abs(want[i + 1] - got[i + 1]) + Math.abs(want[i + 2] - got[i + 2]);
  return Math.round(sum / (want.length / 4) / 3);
}`;
// The Pack's disc in its 600-unit face (TOKEN_DISC), and the circle on the Card's back (plainBackTexture).
const PACK_DISC = `(${DISC})(window.__rip3d.scene.front.mesh.material.map.image, 0.5, 497 / 600, 131 / 600)`;
const BACK_DISC = `(() => { const c = window.__rip3d.scene.card.children[1].material.map.image; return (${DISC})(c, 0.5, (0.53 * c.height) / c.width, 82 / c.width); })()`;

const results = reporter("failure");
const check = results.check;

const browser = await startChromium({ name: "check-rip-plays", command: process.env.CHROMIUM });
try {
  const tab = await openTab(browser.cdpUrl, "about:blank");
  await tab.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: WATCH });
  // A tab behind another draws no frames.
  await tab.send("Page.bringToFront");
  /** @param {string} query */
  const open = async (query) => {
    await tab.send("Page.navigate", { url: `${origin}/dev/rip3d?auto=1&bar=0&${query}` });
    assert(await tab.waitFor(`Boolean(document.querySelector(".rip3d"))`, 120_000), "the rip never opened");
  };
  const tearable = () =>
    tab.waitFor(
      `(() => { const h = document.querySelector(".rip3d-hint"); return !!h && getComputedStyle(h).opacity === "1"; })()`,
      90_000,
    );
  const tear = async () => {
    await sleep(400);
    for (const type of ["mousePressed", "mouseReleased"])
      await tab.send("Input.dispatchMouseEvent", {
        type,
        x: width / 2,
        y: height / 2,
        button: "left",
        clickCount: 1,
      });
  };
  const ended = () => tab.waitFor(`!document.querySelector(".rip3d")`, 40_000);
  /** @param {string} name */
  const played = async (name) => {
    const seen = await tab.js("window.__rip");
    check(
      seen.modes.join() === "3d",
      `${name}: the 3D scene plays to the end`,
      `modes: ${seen.modes.join(" > ")}`,
    );
    check(
      seen.phases.join() === PHASES.join(),
      `${name}: every phase plays, the burst and the details included`,
      `phases: ${seen.phases.join(" > ") || "none"}`,
    );
    check(
      seen.details.join() === "Year,Condition,Rarity",
      `${name}: the Card's three details show before the reveal`,
      `details: ${seen.details.join(", ") || "none"}`,
    );
  };

  await open(`logo=SKYNET&logoUrl=${encodeURIComponent(LOGO)}`);
  assert(await tearable(), "the Pack never became tearable");
  const onPack = await tab.js(PACK_DISC);
  if (SHOT_DIR) await tab.shot(join(SHOT_DIR, "rip-pack.png"));
  check(
    onPack <= LOGO_MATCH,
    "the token's logo is on the 3D Pack before the tear",
    `the disc differs from the logo by ${onPack} of 255 (at most ${LOGO_MATCH})`,
  );
  await tear();
  assert(await tab.waitFor(`window.__rip3d?.scene.hasCard`, 20_000), "the Card never reached the scene");
  const onBack = await tab.js(BACK_DISC);
  check(
    onBack <= LOGO_MATCH,
    "the token's logo is in the circle on the Card's back",
    `the circle differs from the logo by ${onBack} of 255 (at most ${LOGO_MATCH})`,
  );
  await tab.waitFor(`document.querySelector(".rip3d")?.dataset.phase === "rise"`, 20_000);
  if (SHOT_DIR) await tab.shot(join(SHOT_DIR, "rip-card-back.png"));
  assert(await ended(), "the rip never ended");
  await played("a token's Pack");

  await open("landing=3000&delay=5500");
  assert(await tearable(), "the Pack never became tearable");
  await tear();
  assert(await ended(), "the rip never ended");
  await played("torn before the Card, its screen ready before its art");

  await open("motion=reduce");
  assert(
    await tab.waitFor(`Boolean(${tab.button("Open")}) && !(${tab.button("Open")}).disabled`, 30_000),
    "reduced motion: no Open button",
  );
  check(
    await tab.js(
      `!document.querySelector(".rip3d canvas") && document.querySelector(".rip3d").dataset.motion === "reduce"`,
    ),
    "reduced motion: no 3D scene is drawn",
  );
  await tab.js(`(${tab.button("Open")}).click()`);
  check(await ended(), "reduced motion: Open hands over to the Card");
  const still = await tab.js("window.__rip");
  check(
    still.phases.length === 0 && still.modes.join() === "fade",
    "reduced motion: no phase of the 3D rip plays",
    `modes ${still.modes.join(" > ")}, phases ${still.phases.join(" > ")}`,
  );
} finally {
  browser.stop();
}
console.log(results.failed ? `${results.failed} failed` : "all passed");
process.exit(results.failed ? 1 : 0);
