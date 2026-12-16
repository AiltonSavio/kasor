// @ts-check
// BASE_URL=<dev server> [CHROMIUM=<command>] [VIEWPORT=390x844] [SHOT_DIR=<folder>] node scripts/check-checkout-rip-look.mjs
// What a checkout session's look does to the opening scene, on the dev rip screen (`/dev/rip3d`, a development server:
// it publishes the scene), as the checkout window passes it:
// 1. a `cardBack` image fills the circle on the Card's back, read pixel by pixel.
// 2. a `packImage` is the Pack's disc, and with no `cardBack` the Card's back stays plain.
// 3. `ribbon: "hide"`: no frame draws the ribbon, where the default rip draws it.
// Software WebGL plays the same phases; CHROMIUM picks a GPU browser.
import assert from "node:assert/strict";
import { join } from "node:path";
import { openTab, requireBaseUrl, sleep, startChromium } from "./cdp.mjs";

const origin = new URL(requireBaseUrl(process.env.BASE_URL)).origin;
const [width, height] = (process.env.VIEWPORT ?? "390x844").split("x").map(Number);
const SHOT_DIR = process.env.SHOT_DIR;
const SEAL = "/brand/kasor-seal-512.png";
const LOGO = "/dev/token-logos/orange.png";
/** The most a disc may differ from its picture, as the mean distance of a pixel's channels out of 255. */
const MATCH = 30;
/** The least an empty circle differs from a picture it should not hold. */
const APART = 45;

// Runs before the page's own code: whether any frame drew the ribbon, and whether the scene reached the Card.
const WATCH = `(() => {
  const seen = (window.__choices = { ribbonShown: false });
  const frame = () => {
    const scene = window.__rip3d?.scene;
    if (scene?.ribbon?.group?.visible) seen.ribbonShown = true;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
})();`;

// How far the disc at (cx, cy, r) of `picture` (fractions of its width) is from the image at `src`.
const DISC = `async (src, picture, cx, cy, r) => {
  const want = new Image();
  want.src = src;
  await want.decode();
  const side = Math.min(want.naturalWidth, want.naturalHeight);
  const read = (draw) => {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d", { willReadFrequently: true });
    draw(g);
    return g.getImageData(16, 16, 32, 32).data;
  };
  const a = read((g) => g.drawImage(want, (want.naturalWidth - side) / 2, (want.naturalHeight - side) / 2, side, side, 0, 0, 64, 64));
  const w = picture.naturalWidth ?? picture.width;
  const b = read((g) => g.drawImage(picture, (cx - r) * w, (cy - r) * w, 2 * r * w, 2 * r * w, 0, 0, 64, 64));
  let sum = 0;
  for (let i = 0; i < a.length; i += 4) sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
  return Math.round(sum / (a.length / 4) / 3);
}`;
/** @param {string} src */
const packDisc = (src) =>
  `(${DISC})(${JSON.stringify(src)}, window.__rip3d.scene.front.mesh.material.map.image, 0.5, 497 / 600, 131 / 600)`;
/** @param {string} src */
const backDisc = (src) =>
  `(() => { const c = window.__rip3d.scene.card.children[1].material.map.image; return (${DISC})(${JSON.stringify(src)}, c, 0.5, (0.53 * c.height) / c.width, 82 / c.width); })()`;

let failed = 0;
/** @param {boolean} ok @param {string} words @param {string} [detail] */
const check = (ok, words, detail) => {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${words}${!ok && detail ? `\n     ${detail}` : ""}`);
};

const browser = await startChromium({ name: "check-checkout-rip-look", command: process.env.CHROMIUM });
try {
  const tab = await openTab(browser.cdpUrl, "about:blank");
  await tab.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: WATCH });
  await tab.send("Page.bringToFront");
  /** @param {string} query */
  const open = async (query) => {
    await tab.send("Page.navigate", { url: `${origin}/dev/rip3d?auto=1&bar=0&${query}` });
    assert(await tab.waitFor(`Boolean(document.querySelector(".rip3d"))`, 120_000), "the rip never opened");
    assert(
      await tab.waitFor(
        `(() => { const h = document.querySelector(".rip3d-hint"); return !!h && getComputedStyle(h).opacity === "1"; })()`,
        90_000,
      ),
      "the Pack never became tearable",
    );
  };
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
    assert(await tab.waitFor(`window.__rip3d?.scene.hasCard`, 20_000), "the Card never reached the scene");
  };
  /** @param {string} shot */
  const toEnd = async (shot) => {
    await tab.waitFor(`document.querySelector(".rip3d")?.dataset.phase === "rise"`, 20_000);
    if (SHOT_DIR) await tab.shot(join(SHOT_DIR, shot));
    assert(await tab.waitFor(`!document.querySelector(".rip3d")`, 40_000), "the rip never ended");
  };

  await open(`back=${encodeURIComponent(SEAL)}`);
  await tear();
  const sealOnBack = await tab.js(backDisc(SEAL));
  check(
    sealOnBack <= MATCH,
    "a cardBack image fills the circle on the Card's back",
    `differs by ${sealOnBack}`,
  );
  await toEnd("back-kasor.png");
  check(await tab.js("window.__choices.ribbonShown"), "the default rip draws the ribbon");

  await open(`back=none&logo=Demo&logoUrl=${encodeURIComponent(LOGO)}`);
  const logoOnPack = await tab.js(packDisc(LOGO));
  if (SHOT_DIR) await tab.shot(join(SHOT_DIR, "pack-app.png"));
  check(logoOnPack <= MATCH, "a packImage is the Pack's disc", `differs by ${logoOnPack}`);
  await tear();
  const logoOnBack = await tab.js(backDisc(LOGO));
  check(
    logoOnBack >= APART,
    "no cardBack: the Card's back holds no image, even with one on the Pack",
    `differs by only ${logoOnBack}`,
  );
  await toEnd("back-none.png");

  await open("ribbon=hide");
  await tear();
  await toEnd("ribbon-hide.png");
  check(!(await tab.js("window.__choices.ribbonShown")), 'ribbon "hide": no frame draws the ribbon');
} finally {
  browser.stop();
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
