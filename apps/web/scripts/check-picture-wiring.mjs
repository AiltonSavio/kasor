//   BASE_URL=http://localhost:3142 node scripts/check-picture-wiring.mjs
import { openTab, sleep, startChromium } from "./cdp.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:3111";
const SCREEN = `${BASE}/dev/screens/owned`;
const CARD = "HUVJkViaA5Ak6QGW34GJ4utvawfhYf54vcYBBkNM8C9V";
const NAMED = `${BASE}/slab-glimmer-otter.webp`;
const KEPT = "https://dq63y5568o1bp.cloudfront.net/yvK9fkLGPOo5HK7OpVgMznscrqTBarIttBwPdJsvo10";
const KEY = `kasor:picture:${CARD}`;

const chromium = await startChromium({ name: "picture-wiring" });
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};

const tab = await openTab(chromium.cdpUrl, SCREEN);
const { js, waitFor, send } = tab;
await send("Network.enable");

const SHOWN = `[...document.querySelectorAll("img.slab")].filter((i) => i.complete && i.naturalWidth > 0 && getComputedStyle(i).opacity !== "0").map((i) => i.currentSrc || i.src)`;
const asked = (url) => js(`performance.getEntriesByName(${JSON.stringify(url)}).map((e) => Math.round(e.startTime))`);
const load = async () => {
  await send("Page.navigate", { url: SCREEN });
  await waitFor(`document.readyState === "complete" && !!document.querySelector(".slab-wrap, .slab-empty")`, 60_000);
};

await load();
check("the slab shows the address the data names", await waitFor(`${SHOWN}.includes(${JSON.stringify(NAMED)})`, 20_000));
check("an image of the app's own is not kept as the Card's picture", (await js(`localStorage.getItem(${JSON.stringify(KEY)})`)) === null);

await js(`localStorage.setItem(${JSON.stringify(KEY)}, ${JSON.stringify(KEPT)})`);
await load();
check("the slab shows the address this browser keeps for the Card, not the data's", await waitFor(`${SHOWN}.includes(${JSON.stringify(KEPT)})`, 20_000), String(await js(`JSON.stringify(${SHOWN})`)));
check("the data's address is not asked for while the kept one loads", (await asked(NAMED)).length === 0);

await send("Network.setBlockedURLs", { urls: [NAMED, KEPT] });
await load();
const asks = async () =>
  [...(await asked(KEPT)).map((t) => ({ t, which: "kept" })), ...(await asked(NAMED)).map((t) => ({ t, which: "named" }))].sort((x, y) => x.t - y.t);
const rounds = (list) => list.reduce((out, ask) => (out.length && ask.t - out[out.length - 1].at(-1).t < 1500 ? (out[out.length - 1].push(ask), out) : [...out, [ask]]), []);
await waitFor(`performance.getEntriesByName(${JSON.stringify(NAMED)}).length > 0`, 30_000);
for (let i = 0; i < 40 && rounds(await asks()).length < 2; i++) await sleep(250);
await sleep(5000);
const seen = rounds(await asks());
const times = seen.map((r) => r.map((ask) => `${ask.which}@${ask.t}`).join(" ")).join(" | ");
const both = (r) => r?.some((ask) => ask.which === "kept") && r.some((ask) => ask.which === "named");
const wait = seen.length >= 2 ? seen[1][0].t - seen[0].at(-1).t : NaN;
check("each address is asked for, asked again once, and no more", seen.length === 2 && both(seen[0]) && both(seen[1]), times);
check("the kept address is asked for before the data's", seen[0]?.[0].which === "kept" && seen[1]?.[0].which === "kept");
check("the second round starts two seconds after the first has failed", wait >= 1900 && wait <= 4000, `${wait} ms after the first round's last ask`);
check("the empty slab holds the place meanwhile", (await js(`${SHOWN}.length`)) === 0 && (await js(`document.querySelectorAll(".slab-empty").length`)) > 0);
check("an address the slab gave up on is kept no longer", (await js(`localStorage.getItem(${JSON.stringify(KEY)})`)) === null);

await send("Network.setBlockedURLs", { urls: [] });
const before = await js(`performance.timeOrigin`);
await js(`document.dispatchEvent(new Event("visibilitychange"))`);
check("the picture appears when the screen is shown again", await waitFor(`${SHOWN}.includes(${JSON.stringify(NAMED)})`, 15_000));
check("without a reload", (await js(`performance.timeOrigin`)) === before);

await tab.close();
console.log(failed ? `${failed} check(s) FAILED` : "all picture wiring checks passed");
process.exit(failed ? 1 : 0);
