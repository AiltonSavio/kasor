// @ts-check
// BASE_URL=http://localhost:3111 node scripts/install-screenshots.mjs   (from apps/web, with a dev server up)
// BASE_URL=https://kasor.app node scripts/install-screenshots.mjs        mainnet's set, in public/install/mainnet
// A site that hides Pack Split or Borrow (mainnet) gets its own set without the Split view: src/app/manifest.ts.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { mintPath } from "../src/lib/routes.ts";
import { attachTab, STORIES_SEEN, sleep, startChromium } from "./cdp.mjs";

const base = process.env.BASE_URL ?? "http://localhost:3111";
const network = (await fetch(base)).headers.get("x-kasor-network") ?? "devnet";
const packsOnly = network === "mainnet";
const out = join(import.meta.dirname, packsOnly ? "../public/install/mainnet" : "../public/install");
mkdirSync(out, { recursive: true });

const { packs } = await (await fetch(new URL("/api/packs", base))).json();
assert.ok(packs?.length, "the catalogue is empty: the pack screen needs a pack");

// The Pack carousel is on a token's page; USDC's page is at its mainnet mint on every network.
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const shelf = mintPath(USDC);
const shots = [
  {
    file: "packs-phone.webp",
    path: shelf,
    width: 390,
    height: 844,
    scale: 2,
    ready: ".pack-lift.selected img",
  },
  {
    file: "pack-phone.webp",
    path: mintPath(USDC, packs[0].code, { details: true }),
    width: 390,
    height: 844,
    scale: 2,
    ready: "main img",
  },
  {
    file: "split-phone.webp",
    path: `/packs/${packs[0].code}/split`,
    width: 390,
    height: 844,
    scale: 2,
    ready: "main img",
  },
  {
    file: "packs-wide.webp",
    path: shelf,
    width: 1440,
    height: 900,
    scale: 1,
    ready: ".pack-lift.selected img",
  },
];

const taken = packsOnly ? shots.filter((shot) => shot.file !== "split-phone.webp") : shots;
const chromium = await startChromium({ name: "install-shots" });
try {
  const tab = await attachTab(chromium.cdpUrl, "about:blank");
  await tab.send("Emulation.setScrollbarsHidden", { hidden: true });
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });
  for (const { file, path, width, height, scale, ready } of taken) {
    const phone = width < 600;
    await tab.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: scale,
      mobile: phone,
    });
    await tab.send("Emulation.setTouchEmulationEnabled", { enabled: phone });
    await tab.send("Page.navigate", { url: new URL(path, base).href });
    const shown = await tab.waitFor(
      `document.readyState === "complete" && [...document.querySelectorAll(${JSON.stringify(ready)})].some((el) => el.complete ?? true)`,
    );
    assert.ok(shown, `${path} never showed ${ready}`);
    await sleep(2500);
    const { data } = await tab.send("Page.captureScreenshot", { format: "png" });
    const info = await sharp(Buffer.from(data, "base64")).webp({ quality: 82 }).toFile(join(out, file));
    console.log(`wrote ${join(out, file)} (${info.width}x${info.height}) from ${path}`);
  }
} finally {
  chromium.stop();
}
