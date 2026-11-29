// A real-browser check of how a Card's slab is wired (ticket 54), on the fixture screen /dev/screens/owned: it shows the
// address the browser keeps for the Card before the one the data names; when no address loads it asks again once after two
// seconds and then stops; it stops keeping an address it gave up on; and it asks again, and shows the picture without a
// reload, when the screen is shown again. The unit tests cover the rules; this covers the component running them.
//
//   BASE_URL=http://localhost:3142 node scripts/check-picture-wiring.mjs
//
// Starts its own headless Chromium; the dev server must already be running. Exits 1 if any check fails.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openTab, sleep } from "./cdp.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:3111";
const PORT = 9446;
const SCREEN = `${BASE}/dev/screens/owned`;
// The fixture screen's Card and the picture its data names; the kept address is another image the app serves.
const CARD = "HUVJkViaA5Ak6QGW34GJ4utvawfhYf54vcYBBkNM8C9V";
const NAMED = `${BASE}/slab-glimmer-otter.webp`;
const KEPT = `${BASE}/packs/pack-250.webp`;
const KEY = `card-margin:picture:${CARD}`;

const profile = mkdtempSync(join(tmpdir(), "picture-wiring-"));
const chrome = spawn(
  "chromium",
  ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "--no-first-run", "--disable-gpu", "about:blank"],
  { stdio: "ignore" },
);
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};

let tab;
for (let i = 0; i < 40 && !tab; i++) {
  await sleep(250);
  tab = await openTab(`http://localhost:${PORT}`, SCREEN).catch(() => undefined);
}
if (!tab) throw new Error("could not reach Chromium");
const { js, waitFor, send } = tab;
await send("Network.enable");

const SHOWN = `[...document.querySelectorAll("img.slab")].filter((i) => i.complete && i.naturalWidth > 0 && getComputedStyle(i).opacity !== "0").map((i) => i.currentSrc || i.src)`;
const asked = (url) => js(`performance.getEntriesByName(${JSON.stringify(url)}).map((e) => Math.round(e.startTime))`);
const load = async () => {
  await send("Page.navigate", { url: SCREEN });
  await waitFor(`document.readyState === "complete" && !!document.querySelector(".slab-wrap, .slab-empty")`, 60_000);
};

// 1. The data's address is shown when the browser keeps none; a fixture image is not kept for the Card.
await load();
check("the slab shows the address the data names", await waitFor(`${SHOWN}.includes(${JSON.stringify(NAMED)})`, 20_000));
check("an image of the app's own is not kept as the Card's picture", (await js(`localStorage.getItem(${JSON.stringify(KEY)})`)) === null);

// 2. The kept address comes first.
await js(`localStorage.setItem(${JSON.stringify(KEY)}, ${JSON.stringify(KEPT)})`);
await load();
check("the slab shows the address this browser keeps for the Card, not the data's", await waitFor(`${SHOWN}.includes(${JSON.stringify(KEPT)})`, 20_000), String(await js(`JSON.stringify(${SHOWN})`)));
check("the data's address is not asked for while the kept one loads", (await asked(NAMED)).length === 0);

// 3. Nothing loads: each address is asked for twice, two seconds apart, then no more; the kept address is forgotten.
await send("Network.setBlockedURLs", { urls: [NAMED, KEPT] });
await load();
await sleep(7000);
const kept = await asked(KEPT);
const named = await asked(NAMED);
const gap = kept.length === 2 ? kept[1] - kept[0] : NaN;
check("the kept address is asked for twice and no more", kept.length === 2, `asked at ${kept.join(", ")} ms`);
check("the data's address is asked for twice and no more", named.length === 2, `asked at ${named.join(", ")} ms`);
check("the second ask comes two seconds after the first", gap >= 1900 && gap <= 3200, `${gap} ms apart`);
check("the empty slab holds the place meanwhile", (await js(`${SHOWN}.length`)) === 0 && (await js(`document.querySelectorAll(".slab-empty").length`)) > 0);
check("an address the slab gave up on is kept no longer", (await js(`localStorage.getItem(${JSON.stringify(KEY)})`)) === null);

// 4. The screen is shown again: the picture is asked for once more and appears, without a reload.
await send("Network.setBlockedURLs", { urls: [] });
const before = await js(`performance.timeOrigin`);
await js(`document.dispatchEvent(new Event("visibilitychange"))`);
check("the picture appears when the screen is shown again", await waitFor(`${SHOWN}.includes(${JSON.stringify(NAMED)})`, 15_000));
check("without a reload", (await js(`performance.timeOrigin`)) === before);

await tab.close();
chrome.kill();
await sleep(500);
rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
console.log(failed ? `${failed} check(s) FAILED` : "all picture wiring checks passed");
process.exit(failed ? 1 : 0);
