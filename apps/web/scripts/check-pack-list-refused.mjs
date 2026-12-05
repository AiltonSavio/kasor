// A Pack page when the server refuses its pack list, at 390x844. With the dev server up:
//   BASE_URL=http://localhost:3112 [PAGE=/packs/pokemon_25] [SHOT_DIR=<folder>] node scripts/check-pack-list-refused.mjs
// Cloudflare answers 503 with error 1102 when the Worker goes over its CPU time. One or two such answers must not show: the page
// asks again and the pack arrives. When every answer is refused the page says so and offers to look again, and that
// button brings the pack once the server answers.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openTab, STORIES_SEEN, startChromium } from "./cdp.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:3112";
const PAGE = process.env.PAGE ?? "/packs/pokemon_25";
const SHOTS = process.env.SHOT_DIR;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};

const chromium = await startChromium({ name: "pack-list-refused" });
const tab = await openTab(chromium.cdpUrl, "about:blank");
await tab.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });

let refuse = 0;
let refused = 0;
await tab.send("Fetch.enable", { patterns: [{ urlPattern: "*/api/packs", requestStage: "Request" }] });
tab.on((m) => {
  if (m.method !== "Fetch.requestPaused") return;
  const { requestId, request } = m.params;
  if (request.method !== "GET" || refused >= refuse) return void tab.send("Fetch.continueRequest", { requestId });
  refused += 1;
  void tab.send("Fetch.fulfillRequest", {
    requestId,
    responseCode: 503,
    responseHeaders: [{ name: "content-type", value: "text/plain" }],
    body: Buffer.from("error code: 1102").toString("base64"),
  });
});
const open = async (times) => {
  refuse = times;
  refused = 0;
  await tab.send("Page.navigate", { url: BASE + PAGE });
};
const TITLE = `document.querySelector(".pack-page-main .pack-title")?.textContent`;
const TEXT = `document.querySelector(".pack-page-main")?.innerText ?? ""`;
const shot = (name) => (SHOTS ? tab.shot(join(SHOTS, name)) : undefined);

try {
  // Two refusals: a dev server starts the read twice (React strict mode), and each of the two must ask again to
  // get the list. A built app's one read asks twice more.
  await open(2);
  const arrived = await tab.waitFor(TITLE, 20_000);
  check("a refused pack list does not show: the page asks again and the pack arrives", arrived && refused === 2, `refused ${refused}`);
  check("and the page never said the pack was missing", !(await tab.js(TEXT)).includes("not available"));

  await open(Number.POSITIVE_INFINITY);
  const said = await tab.waitFor(`(${TEXT}).includes("This pack could not be loaded")`, 20_000);
  const text = await tab.js(TEXT);
  // A dev server starts the read twice (React strict mode): three refusals for each.
  check("three refusals say the pack could not be loaded", said && refused % 3 === 0, `refused ${refused}: ${text}`);
  check("without calling the pack unavailable", !text.includes("not available right now"));
  await shot("pack-list-refused.png");

  refuse = 0;
  await tab.tap(tab.button("Look again"));
  check("Look again brings the pack once the server answers", await tab.waitFor(TITLE, 20_000));
  await shot("pack-list-recovered.png");

  await open(Number.POSITIVE_INFINITY);
  await tab.waitFor(`(${TEXT}).includes("This pack could not be loaded")`, 20_000);
  await open(0);
  check("a reload is enough too", await tab.waitFor(TITLE, 20_000));
} finally {
  await tab.close();
  await chromium.stop();
}
process.exit(failed ? 1 : 0);
