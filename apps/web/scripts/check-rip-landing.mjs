// Ticket 118: a rip whose move to the Card's screen never commits still reaches the Card's screen. On Ailton's Seeker the
// router took the move and never committed it, and the rip waited on "Your Card is on its way" for over 10 minutes.
//
// With the dev server up (a funded one, as check-motion.mjs WITH_RIP=1 needs: it takes the starter drip for a throwaway demo
// wallet), at 390x844:
//   - the router's request for the Card's screen (`/cards/<card>?_rsc=`) is held and never answered, so its move never commits;
//   - LANDING_WAIT_MS after delivery the rip says "Your Card is in Your Cards" and shows "See your Card", a plain link on top;
//   - the browser asks for the Card's screen as a page, through the service worker as an installed app does, and that page draws
//     the Card's slab.
//
//   BASE_URL=http://localhost:3112 [SHOT_DIR=<folder>] node scripts/check-rip-landing.mjs
// Exits 1 if any check fails, or when the starter drip refuses (the rip was then not checked).
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { attachTab, sleep, startChromium } from "./cdp.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:3112";
const SHOTS = process.env.SHOT_DIR;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
/** `LANDING_WAIT_MS` in src/components/RipProvider.tsx. */
const LANDING_WAIT_MS = 10_000;

let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};

const chromium = await startChromium({ name: "rip-landing" });
const tab = await attachTab(chromium.cdpUrl, "about:blank");
await tab.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
await tab.send("Emulation.setTouchEmulationEnabled", { enabled: true });
const shot = (name) => (SHOTS ? tab.shot(join(SHOTS, name)) : undefined);

// The router's request for a Card's screen (`_rsc`) is paused and never answered; everything else goes through.
const heldRouter = [];
await tab.send("Fetch.enable", { patterns: [{ urlPattern: `${BASE}/cards/*`, requestStage: "Request" }] });
tab.on((m) => {
  if (m.method !== "Fetch.requestPaused") return;
  const { requestId, request } = m.params;
  if (/^\/cards\/[^/]+$/.test(new URL(request.url).pathname) && request.url.includes("_rsc="))
    heldRouter.push({ requestId, url: request.url, at: Date.now() });
  else void tab.send("Fetch.continueRequest", { requestId });
});
// The pages the tab loads, in order.
const pageLoads = [];
await tab.send("Network.enable");
tab.on((m) => {
  if (m.method === "Network.requestWillBeSent" && m.params.type === "Document")
    pageLoads.push({ path: new URL(m.params.request.url).pathname, at: Date.now() });
});

// The page reports the rip's words and its link the moment they are drawn: the page load that follows them can replace the
// page before a read from here would see them.
let lostSeen;
await tab.send("Runtime.addBinding", { name: "__ripLost" });
tab.on((m) => {
  if (m.method === "Runtime.bindingCalled" && m.params.name === "__ripLost" && !lostSeen)
    lostSeen = { at: Date.now(), link: JSON.parse(m.params.payload) };
});
await tab.send("Page.addScriptToEvaluateOnNewDocument", {
  source: `new MutationObserver((_, watch) => {
    const a = [...document.querySelectorAll(".rip3d a")].find((x) => x.textContent === "See your Card");
    if (!a || document.querySelector(".rip3d-line")?.textContent !== "Your Card is in Your Cards") return;
    watch.disconnect();
    const r = a.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    window.__ripLost(JSON.stringify({ href: a.getAttribute("href"), onTop: a === top || a.contains(top), inWindow: r.top >= 0 && r.bottom <= innerHeight, height: Math.round(r.height) }));
  }).observe(document, { childList: true, subtree: true, characterData: true });`,
});
await tab.send("Page.navigate", { url: `${BASE}/` });
await tab.waitFor(`!!document.querySelector(".pack-title")`, 90_000);
await tab.js(
  `localStorage.removeItem("card-margin:wallet"); localStorage.removeItem("card-margin:demo-wallet"); localStorage.setItem("card-margin:guide-seen", "1"); 1`,
);
await tab.send("Page.reload");
await tab.waitFor(`document.querySelector(".site-header button.btn.chip")?.textContent === "Connect wallet"`, 60_000);
await tab.js(`document.querySelector(".site-header button.btn.chip").click()`);
await tab.waitFor(`[...document.querySelectorAll("dialog[open] .btn")].some((b) => b.textContent.includes("demo wallet"))`);
await tab.js(`[...document.querySelectorAll("dialog[open] .btn")].find((b) => b.textContent.includes("demo wallet")).click()`);
// funded when the header shows the wallet and the chosen pack can be ripped with what it holds
const funded = `(() => { const rip = document.querySelector(".btn.rip"); return !!document.querySelector(".site-header .account-menu") && !!rip && !rip.disabled && /^Rip/.test(rip.textContent.trim()) && !/Your balance is \\$0/.test(document.body.innerText); })()`;
await tab.waitFor(`${funded} || !!document.querySelector(".error")`, 120_000);
if (!(await tab.js(funded))) {
  check("the demo wallet gets starter funds", false, await tab.js(`document.querySelector(".error")?.textContent ?? "no funds after 120 s"`));
  console.log("\nthe landing was not checked: it needs starter funds");
  process.exit(1);
}
await sleep(1500);
await tab.js(`document.querySelector(".btn.rip").click()`);
check("the rip covers the window", await tab.waitFor(`!!document.querySelector(".rip3d")`, 20_000));

// The Card is delivered when the router asks for its screen.
const until = async (ok, ms) => {
  const end = Date.now() + ms;
  while (Date.now() < end && !ok()) await sleep(100);
  return ok();
};
const asked = await until(() => heldRouter.length > 0, 180_000);
check("the purchase delivers a Card and the router asks for its screen", asked);
if (!asked) process.exit(1);
const card = new URL(heldRouter[0].url).pathname;
console.log(`      ${card}: the router's request is held, its move cannot commit`);

const early = await until(() => lostSeen !== undefined, LANDING_WAIT_MS - 3000);
check("the rip keeps waiting for the move at first", !early);
await until(() => lostSeen !== undefined, 12_000);
const link = lostSeen?.link;
check(
  "the rip says the Card is in Your Cards and shows See your Card",
  !!link,
  lostSeen ? `${lostSeen.at - heldRouter[0].at} ms after the router asked` : "not within 12 s",
);
check("See your Card links to the Card's screen", link?.href === card, JSON.stringify(link));
check("See your Card is on top, in the window and at least 44 px tall", !!link?.onTop && !!link?.inWindow && link.height >= 44, JSON.stringify(link));

const afterLost = () => pageLoads.filter((l) => l.at >= (lostSeen?.at ?? Infinity) - 1000);
await until(() => afterLost().length > 0, 5000);
check(
  "the browser asks for the Card's screen as a page",
  afterLost().length === 1 && afterLost()[0].path === card,
  JSON.stringify(afterLost().map((l) => l.path)),
);
const drawn = await tab.waitFor(
  `location.pathname === ${JSON.stringify(card)} && !!document.querySelector(".card-page-slab .slab") && !document.querySelector(".rip3d")`,
  90_000,
);
check("the Card's screen loads and draws the Card's slab, the rip gone", drawn, await tab.js(`location.pathname`).catch((e) => e.message));
await shot("rip-landing-card.png");

console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
