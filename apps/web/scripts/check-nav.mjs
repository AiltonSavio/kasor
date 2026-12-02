// A real-browser check of the navigation (ticket 97): the phone's tab bar and the wide screen's header links.
//   - a phone (390x844): the bar is a navigation of three links with 44 px targets; it marks where the Player is; at the end
//     of a long page the last row stands above it; a pinned bar stands on it; a tap on another tab opens it and a tap on
//     the current tab scrolls its screen to the top; How it works puts the bar away and closing it brings the bar back;
//     Your Cards with no wallet points to a pack;
//   - a wide screen (1440x900): no bar; the header holds the same three links, the current one marked, and the wallet
//     button stays last.
//
//   BASE_URL=http://localhost:3112 [SHOT_DIR=<folder>] node scripts/check-nav.mjs
//
// Starts its own headless Chromium; the dev server must already be running (the fixture screens are dev only). Exits 1 if
// any check fails.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { attachTab, sleep, startChromium } from "./cdp.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:3112";
const SHOTS = process.env.SHOT_DIR;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const chromium = await startChromium({ name: "nav" });

let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};

const tab = await attachTab(chromium.cdpUrl, "about:blank");
const shot = (name) => (SHOTS ? tab.shot(join(SHOTS, name)) : undefined);
const open = async (path, ready = `!!document.querySelector(".tabbar")`) => {
  await tab.send("Page.navigate", { url: `${BASE}${path}` });
  const ok = await tab.waitFor(`document.readyState === "complete" && ${ready}`, 60_000);
  await sleep(600);
  return ok;
};
/** The bar as the page draws it: its box, whether it can be seen and reached, its links and which is marked. */
const BAR = `(() => {
  const bar = document.querySelector(".tabbar");
  if (!bar) return null;
  const r = bar.getBoundingClientRect();
  const s = getComputedStyle(bar);
  return {
    tag: bar.tagName, label: bar.getAttribute("aria-label"), top: r.top, bottom: r.bottom, window: innerHeight,
    shown: s.display !== "none" && s.visibility !== "hidden", inert: bar.inert,
    links: [...bar.querySelectorAll("a")].map((a) => {
      const b = a.getBoundingClientRect();
      return { text: a.textContent.trim(), href: a.getAttribute("href"), current: a.getAttribute("aria-current"), w: b.width, h: b.height, icon: !!a.querySelector("svg[aria-hidden=true]") };
    }),
  };
})()`;
const bar = () => tab.js(BAR);
const marked = (b) => b.links.filter((l) => l.current).map((l) => `${l.href}=${l.current}`).join();
/** At the end of the page: the bottom of the last thing a Player reads or taps, and the top of the highest bar fixed to the window's bottom. */
const END = `(async () => {
  scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
  await new Promise((r) => setTimeout(r, 300));
  const fixed = [...document.querySelectorAll(".tabbar, .pinned-bar")].filter((el) => getComputedStyle(el).position === "fixed" && getComputedStyle(el).display !== "none");
  const inBar = (el) => fixed.some((f) => f.contains(el));
  const rows = [...document.querySelectorAll("main *, footer *")].filter((el) => !inBar(el) && el.children.length === 0 && el.getBoundingClientRect().height > 0 && getComputedStyle(el).visibility !== "hidden");
  const last = rows.reduce((m, el) => Math.max(m, el.getBoundingClientRect().bottom), 0);
  // a pinned bar fades in from clear: its first control is where it starts to cover the page
  const tops = fixed.map((f) => (f.matches(".tabbar") ? f : (f.querySelector("button, a, p") ?? f)).getBoundingClientRect().top);
  return { last: Math.round(last), barTop: Math.round(Math.min(...tops)), scrolled: Math.round(scrollY) };
})()`;

// ---- a phone ----
await tab.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
await tab.send("Emulation.setTouchEmulationEnabled", { enabled: true });
await tab.send("Page.navigate", { url: `${BASE}/terms` });
await tab.waitFor(`document.readyState === "complete"`, 60_000);
await tab.js(`localStorage.setItem("card-margin:guide-seen", "1"); localStorage.removeItem("card-margin:wallet"); 1`);

check("phone: the terms open", await open("/terms"));
let b = await bar();
check("phone: the bar is a navigation named Main, fixed to the window's bottom", b?.tag === "NAV" && b.label === "Main" && b.shown && Math.abs(b.bottom - b.window) < 1, JSON.stringify({ top: b?.top, bottom: b?.bottom, window: b?.window }));
check("phone: it holds Packs, Predictions and Your Cards, each an icon with a label", b.links.map((l) => `${l.text}>${l.href}`).join() === "Packs>/,Predictions>/predictions,Your Cards>/cards" && b.links.every((l) => l.icon));
check("phone: each tab takes taps on at least 44 px each way", b.links.every((l) => l.w >= 44 && l.h >= 44), b.links.map((l) => `${Math.round(l.w)}x${Math.round(l.h)}`).join());
check("phone: no tab is marked on a screen outside the three", marked(b) === "", marked(b));
check("phone: the header's links are not drawn", await tab.js(`getComputedStyle(document.querySelector(".site-header .header-nav")).display === "none"`));
let end = await tab.js(END);
check("phone: at the end of a long page the last row stands above the bar", end.scrolled > 0 && end.last <= end.barTop, JSON.stringify(end));
await shot("phone-terms-end.png");

for (const [label, path, mark] of [
  ["Predictions", "/predictions", "/predictions=page"],
  ["Your Cards", "/cards", "/cards=page"],
  ["Packs", "/", "/=page"],
]) {
  await tab.tap(`document.querySelector('.tabbar a[href="${path}"]')`);
  const arrived = await tab.waitFor(`location.pathname === ${JSON.stringify(path)} && !document.documentElement.dataset.vt`, 30_000);
  await sleep(1500);
  b = await bar();
  check(`phone: a tap on ${label} opens it and marks it as the current page`, arrived && marked(b) === mark, marked(b));
  if (path === "/cards") {
    const empty = await tab.js(`JSON.stringify({ text: /No Cards yet\\. Rip a pack to get your first\\./.test(document.querySelector("main").innerText), rip: document.querySelector("main a.btn.primary")?.getAttribute("href") })`);
    check("phone: Your Cards with no wallet says there are no Cards yet and points to a pack", empty === '{"text":true,"rip":"/"}', empty);
  }
  await shot(`phone-${label.toLowerCase().replace(" ", "-")}.png`);
}

// a screen under a tab, with a bar pinned to the bottom
check("phone: a Card's screen opens (fixture)", await open("/dev/screens/owned", `!!document.querySelector(".pinned-bar")`));
b = await bar();
check("phone: a screen under a tab marks the tab as its section", marked(b) === "/cards=true", marked(b));
const pinned = await tab.js(`(() => { const p = [...document.querySelectorAll(".pinned-bar button, .pinned-bar a")].map((el) => el.getBoundingClientRect().bottom); return { lowest: Math.round(Math.max(...p)), barTop: Math.round(document.querySelector(".tabbar").getBoundingClientRect().top) }; })()`);
check("phone: the pinned bar's buttons stand on the tab bar, not under it", pinned.lowest <= pinned.barTop, JSON.stringify(pinned));
await shot("phone-card.png");
end = await tab.js(END);
check("phone: at the end of that screen the last row stands above both bars", end.last <= end.barTop, JSON.stringify(end));

// the current tab scrolls its screen to the top (a short window, so the list scrolls)
await tab.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 520, deviceScaleFactor: 3, mobile: true });
check("phone: Your Cards opens (fixture)", await open("/dev/screens/yours"));
await tab.js(`scrollTo({ top: 400, behavior: "instant" }); 1`);
await sleep(300);
const before = await tab.js(`Math.round(scrollY)`);
await tab.tap(`document.querySelector('.tabbar a[href="/cards"]')`);
const atTop = await tab.waitFor(`scrollY === 0`, 5000);
check("phone: a tap on the current tab scrolls its screen to the top and stays on it", before > 0 && atTop && (await tab.js(`location.pathname`)) === "/dev/screens/yours", `scrolled ${before} before`);
await tab.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });

// a full-screen flow puts the bar away
check("phone: the terms open again", await open("/terms"));
await tab.tap(`[...document.querySelectorAll("footer button")].find((el) => el.textContent.trim() === "How it works")`);
const story = await tab.waitFor(`!!document.querySelector("dialog.story[open]")`, 15_000);
await sleep(400);
b = await bar();
check("phone: How it works puts the bar away, out of reach", story && !b.shown && b.inert, JSON.stringify({ story, shown: b.shown, inert: b.inert }));
const room = await tab.js(`getComputedStyle(document.body).paddingBottom`);
check("phone: the page behind keeps the bar's room, so nothing moves", room === "58px", room);
await shot("phone-how-it-works.png");
await tab.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
await tab.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
const closed = await tab.waitFor(`!document.querySelector("dialog.story[open]")`, 10_000);
await sleep(300);
b = await bar();
check("phone: closing it brings the bar back", closed && b.shown && !b.inert, JSON.stringify({ closed, shown: b.shown, inert: b.inert }));

// ---- a wide screen ----
await tab.send("Emulation.setTouchEmulationEnabled", { enabled: false });
await tab.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
for (const [label, path, mark] of [
  ["Packs", "/", "/=page"],
  ["Predictions", "/predictions", "/predictions=page"],
  ["Your Cards", "/cards", "/cards=page"],
]) {
  check(`wide: ${label} opens`, await open(path, `!!document.querySelector(".site-header .header-nav a")`));
  await sleep(1200);
  const h = JSON.parse(
    await tab.js(`JSON.stringify((() => {
      const nav = document.querySelector(".site-header .header-nav");
      const links = [...nav.querySelectorAll("a")];
      const wallet = document.querySelector(".site-header .account-menu, .site-header > .btn.chip");
      return {
        tag: nav.tagName, label: nav.getAttribute("aria-label"), shown: getComputedStyle(nav).display !== "none",
        links: links.map((a) => a.textContent.trim() + ">" + a.getAttribute("href")).join(),
        marked: links.filter((a) => a.getAttribute("aria-current")).map((a) => a.getAttribute("href") + "=" + a.getAttribute("aria-current")).join(),
        underline: links.map((a) => getComputedStyle(a, "::after").content !== "none"),
        order: [document.querySelector(".site-header .wordmark"), ...links, wallet].map((el) => Math.round(el.getBoundingClientRect().left)),
        right: Math.round(document.querySelector(".site-header").getBoundingClientRect().right - wallet.getBoundingClientRect().right),
        bar: getComputedStyle(document.querySelector(".tabbar")).display,
        room: getComputedStyle(document.body).paddingBottom,
      };
    })())`),
  );
  check(`wide: ${label}: no tab bar, and the page keeps no room for one`, h.bar === "none" && h.room === "0px", `${h.bar}, ${h.room}`);
  check(`wide: ${label}: the header holds the same three links, as a navigation named Main`, h.tag === "NAV" && h.label === "Main" && h.shown && h.links === "Packs>/,Predictions>/predictions,Your Cards>/cards", h.links);
  check(`wide: ${label}: the current link is marked, and not by colour alone`, h.marked === mark && h.underline.filter(Boolean).length === 1, `${h.marked} ${JSON.stringify(h.underline)}`);
  check(`wide: ${label}: the name, the links, then the wallet button at the right edge`, h.order.every((x, i) => i === 0 || x > h.order[i - 1]) && h.right === 0, JSON.stringify({ order: h.order, right: h.right }));
  await shot(`wide-${label.toLowerCase().replace(" ", "-")}.png`);
}

await tab.close();
console.log(failed ? `\n${failed} check(s) FAILED` : "\nall checks passed");
process.exit(failed ? 1 : 0);
