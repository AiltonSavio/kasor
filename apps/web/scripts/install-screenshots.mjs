// The screenshots an install prompt shows (ticket 105): `src/app/manifest.ts` lists the files this writes to
// public/install/. Phone screens at 390x844 (2x), one desktop screen at 1440x900. Retake them when the screens change
// and when the app runs on mainnet (devnet shows its strip).
//
// BASE_URL=http://localhost:3111 node scripts/install-screenshots.mjs   (from apps/web, with a dev server up)
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { attachTab, STORIES_SEEN, sleep, startChromium } from "./cdp.mjs";

const base = process.env.BASE_URL ?? "http://localhost:3111";
const out = join(import.meta.dirname, "../public/install");
mkdirSync(out, { recursive: true });

const { packs } = await (await fetch(new URL("/api/packs", base))).json();
assert.ok(packs?.length, "the catalogue is empty: the pack screen needs a pack");

const shots = [
  { file: "packs-phone.webp", path: "/", width: 390, height: 844, scale: 2, ready: ".pack-lift.selected img" },
  { file: "pack-phone.webp", path: `/packs/${packs[0].code}`, width: 390, height: 844, scale: 2, ready: "main img" },
  { file: "split-phone.webp", path: `/packs/${packs[0].code}/split`, width: 390, height: 844, scale: 2, ready: "main img" },
  { file: "packs-wide.webp", path: "/", width: 1440, height: 900, scale: 1, ready: ".pack-lift.selected img" },
];

const chromium = await startChromium({ name: "install-shots" });
try {
  const tab = await attachTab(chromium.cdpUrl, "about:blank");
  await tab.send("Emulation.setScrollbarsHidden", { hidden: true });
  // the screens themselves, not the story Pack Split offers on its first visit
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });
  for (const { file, path, width, height, scale, ready } of shots) {
    const phone = width < 600;
    await tab.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: phone });
    await tab.send("Emulation.setTouchEmulationEnabled", { enabled: phone });
    await tab.send("Page.navigate", { url: new URL(path, base).href });
    const shown = await tab.waitFor(
      `document.readyState === "complete" && [...document.querySelectorAll(${JSON.stringify(ready)})].some((el) => el.complete ?? true)`,
    );
    assert.ok(shown, `${path} never showed ${ready}`);
    await sleep(2500); // the entrance and the carousel settle
    const { data } = await tab.send("Page.captureScreenshot", { format: "png" });
    const info = await sharp(Buffer.from(data, "base64")).webp({ quality: 82 }).toFile(join(out, file));
    console.log(`wrote public/install/${file} (${info.width}x${info.height}) from ${path}`);
  }
} finally {
  chromium.stop();
}
