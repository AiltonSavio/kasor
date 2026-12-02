// A real-browser check of the app's dialogs (Connect wallet) at a desktop and a
// phone size: each opens as a modal dialog, keeps focus inside, closes on Escape and on a click on the backdrop and
// gives focus back, is never cut off by the window, and leaves the page behind exactly where it was.
//
//   BASE_URL=http://localhost:3112 [SHOT_DIR=<folder for screenshots>] [WITH_WALLET=1] node scripts/check-dialogs.mjs
//
// WITH_WALLET=1 also creates a throwaway devnet demo wallet in the script's own browser profile, takes the starter
// funds, rips one pack, and then checks the owned Card screen and the borrow dialog (needs a funded dev server: the
// drip funder key and a pack that can be ripped). It spends a few dollars of devnet USDC.
//
// Starts its own headless Chromium; the dev server must already be running. Exits 1 if any check fails.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startChromium } from "./cdp.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:3112";
const SHOTS = process.env.SHOT_DIR;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

// Its own browser on a free port, with a profile that is removed when the script ends; the helper refuses a browser it did
// not start (see startChromium), so the script can never drive someone's phone.
const chromium = await startChromium({ name: "dialogs" });
let failed = 0;
const consoleErrors = [];
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};

async function connect() {
  for (let i = 0; i < 40; i++) {
    try {
      const targets = await (await fetch(`${chromium.cdpUrl}/json`)).json();
      const page = targets.find((t) => t.type === "page" && !t.url.startsWith("chrome"));
      if (page) {
        const ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((r) => ws.addEventListener("open", r));
        let id = 0;
        const pending = new Map();
        ws.addEventListener("message", (ev) => {
          const m = JSON.parse(ev.data);
          // console errors, uncaught exceptions and failed requests logged by the browser, for the clean-load checks
          if (m.method === "Runtime.consoleAPICalled" && (m.params.type === "error" || m.params.type === "warning")) consoleErrors.push(`${m.params.type}: ${m.params.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 300)}`);
          else if (m.method === "Runtime.exceptionThrown") consoleErrors.push(`exception: ${(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 300)}`);
          else if (m.method === "Log.entryAdded" && (m.params.entry.level === "error" || m.params.entry.level === "warning")) consoleErrors.push(`${m.params.entry.text.slice(0, 160)} ${m.params.entry.url ?? ""}`);
          if (m.id && pending.has(m.id)) {
            const { resolve, reject } = pending.get(m.id);
            pending.delete(m.id);
            m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
          }
        });
        const send = (method, params = {}) => new Promise((resolve, reject) => { const i = ++id; pending.set(i, { resolve, reject }); ws.send(JSON.stringify({ id: i, method, params })); });
        return send;
      }
    } catch {}
    await sleep(250);
  }
  throw new Error("could not reach Chromium");
}

const send = await connect();
const js = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};
const waitFor = async (expression, timeout = 15000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await js(expression).catch(() => false)) return true;
    await sleep(150);
  }
  return false;
};
// A wait whose failure is a failed check, never a silent pass-through to measurements of a page that is not there.
const must = async (name, expression, timeout = 15000) => {
  const ok = await waitFor(expression, timeout);
  if (!ok) check(name, false, "timed out");
  return ok;
};
// React has attached to a node once it has hydrated: its props are stored on the DOM node. A click before then does nothing.
const hydrated = (selector) => `(() => { const e = document.querySelector(${JSON.stringify(selector)}); return !!e && Object.keys(e).some((k) => k.startsWith("__reactProps")); })()`;
const key = async (k, code) => {
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, windowsVirtualKeyCode: code });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, windowsVirtualKeyCode: code });
};
const click = async (x, y) => {
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
};
const shot = async (name) => {
  if (!SHOTS) return;
  const r = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, name), Buffer.from(r.data, "base64"));
};

// What of the page must not move while a dialog is open.
const PAGE = `(() => {
  const box = (sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(","); };
  return JSON.stringify({ wordmark: box(".wordmark"), pill: box(".topbar .btn.chip"), carousel: box(".carousel"), rip: box(".btn.rip"), title: box(".pack-title"), scrollY: Math.round(scrollY) });
})()`;

// Connect wallet is the dialog reachable without a wallet. The borrow sheet needs a funded wallet holding a Card, so
// it is checked by hand (see the ticket) and by e2e flows rather than here.
const OPENERS = {
  "Connect wallet": `document.querySelector(".topbar button[aria-haspopup=dialog]")`,
};

await send("Page.enable");
await send("Runtime.enable");
await send("Log.enable");
// Open the actual disclosure near the pinned bar on a phone, or at its natural position above
// the in-flow bar on desktop. Card and Loan disclosures also exercise the usual below placement.
async function checkInfoBoxes(screen, path, viewport) {
  const nearBar = screen === "perps" || screen === "predictions";
  const tag = `${viewport} ${screen}`;
  await send("Page.navigate", { url: `${BASE}${path}` });
  const ready = [
    `location.pathname === ${JSON.stringify(path)}`,
    hydrated(".info-btn"),
    '!!document.querySelector(".pinned-bar button")',
  ];
  if (screen === "perps") ready.push('!!document.getElementById("ticket-email-note")');
  if (!(await must(`${tag} has info buttons and actions`, ready.join(" && ")))) return;
  await js("document.fonts.ready.then(() => true)");
  const ids = await js(`[...document.querySelectorAll(".info-btn")].filter(b => b.getClientRects().length).map(b => b.getAttribute("aria-controls"))`);
  check(`${tag} has a visible info button`, ids.length > 0);
  let openedAbove = false;
  for (const [index, id] of ids.entries()) {
    const box = `document.getElementById(${JSON.stringify(id)})`;
    const trigger = `document.querySelector('[aria-controls="' + CSS.escape(${JSON.stringify(id)}) + '"]')`;
    const label = await js(`(() => {
      const button = ${trigger};
      const bar = document.querySelector(".pinned-bar");
      button.scrollIntoView({ block: "center", behavior: "instant" });
      if (${nearBar} && getComputedStyle(bar).position === "fixed")
        window.scrollBy({ top: button.getBoundingClientRect().bottom - bar.getBoundingClientRect().top + 12, behavior: "instant" });
      button.click();
      return button.getAttribute("aria-label");
    })()`);
    const name = `${tag} ${label}`;
    if (!(await must(`${name} opens`, `${trigger}.getAttribute("aria-expanded") === "true" && ${box}.offsetHeight > 0`))) continue;
    await js(`Promise.all(${box}.getAnimations().map(a => a.finished)).then(() => true)`);
    const result = await js(`(() => {
      const pop = ${box};
      const r = pop.getBoundingClientRect(), b = ${trigger}.getBoundingClientRect();
      const bar = document.querySelector(".pinned-bar").getBoundingClientRect();
      const above = r.bottom <= b.top;
      return {
        fits: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight,
        clear: r.bottom <= bar.top || r.top >= bar.bottom || r.right <= bar.left || r.left >= bar.right,
        readable: [r.top + 8, r.bottom - 8].every(y =>
          [r.left + 12, r.right - 12].every(x => pop.contains(document.elementFromPoint(x, y)))),
        below: r.top >= b.bottom,
        above
      };
    })()`);
    openedAbove ||= result.above;
    check(`${name} is inside the window and clear of the action bar`,
      result.fits && result.clear && result.readable, JSON.stringify(result));
    if (screen === "card" || screen === "loan-overdue")
      check(`${name} still opens below with room to spare`, result.below);
    await shot(`info-${screen}-${index + 1}-${viewport}.png`);
    await key("Escape", 27);
  }
  if (nearBar) check(`${tag} opens above a button near the bar`, openedAbove);
}
// Exercise the optional email disclosure too, regardless of the local Attestor configuration.
const capabilitiesFixture = await send("Page.addScriptToEvaluateOnNewDocument", { source: `
  const originalFetch = window.fetch;
  window.fetch = (input, init) => input === "/api/attest/capabilities"
    ? Promise.resolve(Response.json({ borrowing: true, email: true }))
    : originalFetch(input, init);
` });
for (const [width, height] of [[1440, 900], [390, 844]]) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  const viewport = `${width}x${height}`;
  await checkInfoBoxes("perps", "/dev/screens/ticket", viewport);
  await checkInfoBoxes("predictions", "/dev/screens/predict-event", viewport);
  await checkInfoBoxes("card", "/dev/screens/owned", viewport);
  await checkInfoBoxes("loan", "/dev/forfeit/live", viewport);
  await checkInfoBoxes("loan-overdue", "/dev/forfeit/overdue", viewport);
}
/**
 * One dialog, opened by `opener` (an expression for the element that opens it): modal and labelled, focus inside, fits the
 * window (a centred modal on a desktop), the page behind still, Tab kept inside, Escape and the backdrop close it and focus
 * goes back, and on a phone the sheet drags by its heading.
 */
async function checkDialog(tag, opener, mobile) {
  const before = await js(PAGE);
  await js(`(${opener}).focus()`);
  await js(`(${opener}).click()`);
  const opened = await waitFor(`document.querySelectorAll("dialog[open]").length === 1`);
  check(`${tag}: opens as one modal dialog`, opened);
  if (!opened) return;
  await sleep(500);
  const st = JSON.parse(
    await js(`(() => { const d = document.querySelector("dialog[open]"); const r = d.getBoundingClientRect(); const b = d.querySelector(".dialog-body");
      return JSON.stringify({ top: r.top, bottom: r.bottom, left: r.left, right: r.right, vh: innerHeight, vw: innerWidth, modal: d.matches(":modal"), inside: d.contains(document.activeElement), htmlOverflow: getComputedStyle(document.documentElement).overflow, bodyScrolls: b.scrollHeight > b.clientHeight, label: d.getAttribute("aria-label") }); })()`),
  );
  check(`${tag}: is modal and labelled`, st.modal && Boolean(st.label), st.label);
  check(`${tag}: focus starts inside`, st.inside);
  check(`${tag}: fits the window`, st.top >= 0 && st.bottom <= st.vh + 0.5 && st.left >= 0 && st.right <= st.vw + 0.5, `top ${Math.round(st.top)} bottom ${Math.round(st.bottom)} of ${st.vh}${st.bodyScrolls ? ", body scrolls inside" : ""}`);
  if (!mobile) {
    const m = JSON.parse(await js(`(() => { const r = document.querySelector("dialog[open]").getBoundingClientRect(); return JSON.stringify({ left: r.left, right: r.right, width: r.width, vw: innerWidth }); })()`));
    const centred = Math.abs(m.left - (m.vw - m.right)) <= 20 && m.width <= 560 && m.left > 0;
    check(`${tag}: on a desktop it is a centred modal, not a side panel`, centred, `${Math.round(m.width)}px wide, ${Math.round(m.left)}px from the left, ${Math.round(m.vw - m.right)}px from the right`);
  }
  check(`${tag}: page behind does not scroll`, st.htmlOverflow === "hidden", `overflow ${st.htmlOverflow}`);
  await shot(`dialog-${tag.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`);
  // focus stays inside through a full Tab cycle and a Shift+Tab
  let stayed = true;
  for (let i = 0; i < 14; i++) {
    await key("Tab", 9);
    stayed &&= await js(`document.querySelector("dialog[open]").contains(document.activeElement)`);
  }
  check(`${tag}: Tab cannot leave the dialog`, stayed);
  const during = await js(PAGE);
  check(`${tag}: nothing in the page behind moves while it is open`, during === before, during === before ? "" : `${before} -> ${during}`);
  // Escape closes and gives focus back
  await key("Escape", 27);
  const closedByEscape = await waitFor(`document.querySelectorAll("dialog[open]").length === 0`);
  check(`${tag}: Escape closes it`, closedByEscape);
  check(`${tag}: focus goes back to what opened it`, await js(`document.activeElement === (${opener})`));
  check(`${tag}: the page is where it was`, (await js(PAGE)) === before);
  // a click on the backdrop closes it
  await js(`(${opener}).click()`);
  await waitFor(`document.querySelectorAll("dialog[open]").length === 1`);
  await sleep(700);
  const open1 = await js(`document.querySelectorAll("dialog[open]").length`);
  await click(mobile ? 195 : 40, mobile ? 20 : 40);
  check(`${tag}: a click on the backdrop closes it`, await waitFor(`document.querySelectorAll("dialog[open]").length === 0`), `open before the click: ${open1}`);
  await sleep(300);
  if (mobile) {
    // a bottom sheet drags by its heading: a short drag snaps back, a long one closes it
    const drag = async (dy) => {
      const y0 = await js(`(() => { const r = document.querySelector("dialog[open] .dialog-head").getBoundingClientRect(); return r.top + r.height / 2; })()`);
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 150, y: y0 });
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x: 150, y: y0, button: "left", clickCount: 1 });
      for (let i = 1; i <= 6; i++) await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 150, y: y0 + (dy * i) / 6, buttons: 1 });
      await sleep(400);
      const moved = await js(`document.querySelector("dialog[open]").style.transform`);
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 150, y: y0 + dy, button: "left", clickCount: 1 });
      return moved;
    };
    await js(`(${opener}).click()`);
    await waitFor(`document.querySelectorAll("dialog[open]").length === 1`);
    await sleep(700);
    const moved = await drag(40);
    await sleep(500);
    check(`${tag}: the sheet follows a drag on its heading`, /translateY\(/.test(moved), moved);
    check(`${tag}: a short drag snaps back`, await js(`document.querySelectorAll("dialog[open]").length === 1 && document.querySelector("dialog[open]").getBoundingClientRect().bottom <= innerHeight + 0.5`));
    await key("Escape", 27);
    await waitFor(`document.querySelectorAll("dialog[open]").length === 0`);
    await js(`(${opener}).click()`);
    await waitFor(`document.querySelectorAll("dialog[open]").length === 1`);
    await sleep(700);
    const movedFar = await drag(320);
    check(`${tag}: a long drag down closes the sheet`, await waitFor(`document.querySelectorAll("dialog[open]").length === 0`, 4000), movedFar);
    await sleep(300);
  }
}

await send("Page.removeScriptToEvaluateOnNewDocument", capabilitiesFixture);
for (const [width, height] of [[1896, 943], [390, 844]]) {
  const tag = `${width}x${height} sale confirmation`;
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  await send("Page.navigate", { url: `${BASE}/dev/screens/sale-confirm` });
  if (!(await must(`${tag} opens`, '!!document.querySelector("dialog[open] .sale-confirm button:last-child")'))) continue;
  await js("document.fonts.ready.then(() => true)");
  const gap = await js(`(() => {
    const dialog = document.querySelector("dialog[open]");
    const back = dialog.querySelector(".sale-confirm .actions button:last-child");
    return Math.round(dialog.getBoundingClientRect().bottom - back.getBoundingClientRect().bottom);
  })()`);
  check(`${tag} ends just below Back`, gap >= 0 && gap <= 32, `${gap}px below Back`);
}
for (const [w, h, mobile, label] of [[1440, 900, false, "1440x900"], [390, 844, true, "390x844"]]) {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile });
  await send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await send("Page.navigate", { url: BASE });
  if (!(await waitFor(`!!document.querySelector(".pack-title") && [...document.querySelectorAll(".pack-img img")].every((i) => i.complete)`))) {
    check(`${label}: the first screen loads`, false);
    continue;
  }
  // What is measured is the page behind a dialog, so it is measured once the page is ready: hydrated (the header's button answers
  // a click), the pack's real content in place of its skeleton, and its entrance finished. The skeleton-to-content swap is not
  // this check's business (ticket 59 covers the first paint).
  if (!(await must(`${label}: the page hydrates, shows its first pack and settles`, `${hydrated(".topbar button[aria-haspopup=dialog]")} && (document.querySelector(".pack-title")?.textContent ?? "").length > 0 && document.querySelector(".pack-info")?.getAnimations().length === 0`, 45000))) continue;
  for (const [name, opener] of Object.entries(OPENERS)) await checkDialog(`${label} ${name}`, opener, mobile);
}

// A market's own screen (ticket 99): on a phone the bet sheet opens from Yes like every dialog; on a wide screen the trade
// panel stands beside the market instead, with no bar and no sheet
{
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await send("Page.navigate", { url: `${BASE}/dev/screens/market` });
  if (await must("390x844 bet sheet: the market's screen hydrates", hydrated(".ms-bar button"), 45000))
    await checkDialog("390x844 bet sheet", `document.querySelector(".ms-bar button")`, true);
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: `${BASE}/dev/screens/market` });
  if (await must("1440x900 trade panel: the market's screen hydrates", hydrated(".ms-panel .bs-place"), 45000)) {
    const wide = JSON.parse(
      await js(`(() => { const p = document.querySelector(".ms-panel").getBoundingClientRect(); const m = document.querySelector(".ms-main").getBoundingClientRect(); return JSON.stringify({ beside: p.left >= m.right, top: p.top, bottom: p.bottom, vh: innerHeight, bar: !!document.querySelector(".ms-bar")?.getClientRects().length, dialogs: document.querySelectorAll("dialog[open]").length }); })()`),
    );
    check("1440x900 trade panel: beside the market, inside the window", wide.beside && wide.top >= 0 && wide.bottom <= wide.vh, JSON.stringify(wide));
    check("1440x900 trade panel: no Yes and No bar and no sheet", !wide.bar && wide.dialogs === 0, JSON.stringify(wide));
    await shot("market-panel-1440x900.png");
  }
}

// The guide ("How it works", a full-screen story), reopened from the footer: six steps announced as "Step N of 6: title",
// Back and Next, the X on every step, fits the window, closes on the X. (Skip belongs to the purchase's first run only.)
const GUIDE_COUNTER = `document.querySelector("dialog[open] .visually-hidden[aria-live]")?.textContent?.match(/^Step \\d of 6/)?.[0] ?? null`;
for (const [w, h, mobile, label] of [[1440, 900, false, "1440x900"], [390, 844, true, "390x844"]]) {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile });
  await send("Page.navigate", { url: BASE });
  if (!(await must(`${label} guide: the page hydrates`, `!!document.querySelector(".pack-title") && ${hydrated(".site-foot button")}`, 45000))) continue;
  await js(`[...document.querySelectorAll(".site-foot button")].find((b) => b.textContent.includes("How it works")).click()`);
  const opened = await waitFor(`document.querySelectorAll("dialog[open]").length === 1`, 5000);
  check(`${label} guide: "How it works" in the footer opens it`, opened);
  if (!opened) continue;
  await sleep(500);
  const full = JSON.parse(await js(`(() => { const r = document.querySelector("dialog[open]").getBoundingClientRect(); return JSON.stringify({ w: r.width, h: r.height, vw: innerWidth, vh: innerHeight }); })()`));
  check(`${label} guide: a full-screen story (the page's own scrollbar may take up to 20px)`, full.w >= full.vw - 20 && full.h >= full.vh - 1, `${Math.round(full.w)}x${Math.round(full.h)} in ${full.vw}x${full.vh}`);
  let allSteps = true;
  let skipEverywhere = true;
  for (let i = 1; i <= 6; i++) {
    const st = JSON.parse(await js(`JSON.stringify({ counter: ${GUIDE_COUNTER}, skip: !!document.querySelector('dialog[open] .story-x'), top: document.querySelector("dialog[open]").getBoundingClientRect().top, bottom: document.querySelector("dialog[open]").getBoundingClientRect().bottom, vh: innerHeight, scrolls: (() => { const b = document.querySelector("dialog[open] .story-body"); return b.scrollHeight > b.clientHeight + 1; })() })`));
    allSteps &&= st.counter === `Step ${i} of 6` && st.bottom <= st.vh + 0.5 && st.top >= 0;
    skipEverywhere &&= st.skip;
    if (i === 3) await shot(`guide-step-3-${label}.png`);
    if (i < 6) await js(`document.querySelector("dialog[open] .story-next").click()`);
  }
  check(`${label} guide: six steps with a counter, each inside the window`, allSteps);
  check(`${label} guide: the X is on every step`, skipEverywhere);
  await js(`document.querySelector("dialog[open] .story-x").click()`);
  check(`${label} guide: the X closes it`, await waitFor(`document.querySelectorAll("dialog[open]").length === 0`));
}

// The guide on a phone, with real touch input: a tap on each of its buttons (Next, Back, the X, Close) does what a click does.
// (A tap is sent only once the sheet has stopped moving, as a thumb would land on it.)
{
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await send("Page.navigate", { url: BASE });
  const touchReady = await must("390x844 guide, real touch: the page hydrates", `!!document.querySelector(".pack-title") && ${hydrated(".site-foot button")}`, 45000);
  const tap = async (matcher) => {
    const rectOf = () => js(`(() => { const b = [...document.querySelectorAll("dialog[open] button")].find((b) => ${matcher}); if (!b) return null; const r = b.getBoundingClientRect(); return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]); })()`);
    let at = await rectOf();
    for (let i = 0; i < 30; i++) {
      await sleep(120);
      const next = await rectOf();
      if (next && next === at) break;
      at = next;
    }
    if (!at) return false;
    const [x, y] = JSON.parse(at);
    const hit = await js(`(() => { const e = document.elementFromPoint(${x}, ${y}); return !!e && !!e.closest("dialog[open]"); })()`);
    await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 1 }] });
    await sleep(50);
    await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await sleep(300);
    return hit;
  };
  const opener = `[...document.querySelectorAll(".site-foot button")].find((b) => b.textContent.includes("How it works")).click()`;
  const counter = () => js(GUIDE_COUNTER);
  let touchOpened = false;
  if (touchReady) {
    await js(opener);
    touchOpened = await waitFor(`document.querySelectorAll("dialog[open]").length === 1`, 5000);
    check("390x844 guide, real touch: it opens", touchOpened);
  }
  await tap(`b.textContent === "Next"`);
  check("390x844 guide, real touch: a tap on Next goes to step 2", (await counter()) === "Step 2 of 6", String(await counter()));
  await tap(`b.getAttribute("aria-label") === "Back"`);
  check("390x844 guide, real touch: a tap on Back returns to step 1", (await counter()) === "Step 1 of 6", String(await counter()));
  await tap(`b.getAttribute("aria-label") === "Close"`);
  check("390x844 guide, real touch: a tap on the X closes it", await waitFor(`document.querySelectorAll("dialog[open]").length === 0`, 3000));
  await send("Emulation.setTouchEmulationEnabled", { enabled: false });
}

const packs = await (await fetch(`${BASE}/api/packs`)).json().catch(() => ({ packs: [] }));
// Every main screen loads with no console error and no Next dev-overlay issue (a duplicate React key, a hydration
// mismatch, a failed request logged as an error). The Card screen is checked when LOAN_CARD names one.
const cleanScreens = [["home", "/"], ["/cards", "/cards"], ["/terms", "/terms"]];
if (packs.packs?.[0]) cleanScreens.push(["pack screen", `/packs/${packs.packs[0].code}`]);
if (process.env.LOAN_CARD) cleanScreens.push(["Card screen", `/cards/${process.env.LOAN_CARD}`]);
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
for (const [name, path] of cleanScreens) {
  consoleErrors.length = 0;
  await send("Page.navigate", { url: `${BASE}${path}` });
  await waitFor(`document.body.innerText.length > 60`, 45000);
  await sleep(6000);
  // The pack screen's card grid loads a page at a time as it is scrolled: scroll it through three more pages.
  if (name === "pack screen") {
    for (let i = 0; i < 3; i++) {
      await js(`window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" })`);
      await sleep(2500);
    }
  }
  const issues = await js(`(() => { const t = document.querySelector("nextjs-portal")?.shadowRoot?.textContent ?? ""; const m = t.match(/(\\d+)\\s+Issues?\\b/); return m ? Number(m[1]) : 0; })()`);
  check(`${name}: loads with no console warning or error`, consoleErrors.length === 0, consoleErrors.slice(0, 2).join(" | "));
  check(`${name}: shows no dev overlay issue`, issues === 0, `${issues} issue(s)`);
}

// The pack screen's card grid at desktop and phone sizes: columns use the width, no tile overlaps another, no caption or
// price runs outside its own tile, and no card address appears twice in the cards view.
const gridSizes = [[1280, 720, false], [1536, 864, false], [1920, 1080, false], [390, 844, true]];
if (packs.packs?.[0]) {
  for (const [w, h, mobile] of gridSizes) {
    const label = `${w}x${h}`;
    await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile });
    await send("Page.navigate", { url: `${BASE}/packs/${packs.packs[0].code}` });
    const loaded = await waitFor(`document.querySelectorAll(".grid-card[data-address]").length >= 8`, 45000);
    check(`${label} pack grid: loads its cards`, loaded);
    if (!loaded) continue;
    await sleep(1500);
    const g = JSON.parse(await js(`JSON.stringify((() => {
      const tiles = [...document.querySelectorAll(".card-grid .grid-card")];
      const rects = tiles.map((t) => t.getBoundingClientRect());
      let overlaps = 0;
      for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) overlaps++;
      }
      let spill = 0;
      tiles.forEach((t) => { const r = t.getBoundingClientRect(); t.querySelectorAll(".grid-name, .grid-value, .grid-slab").forEach((c) => { const q = c.getBoundingClientRect(); if (q.left < r.left - 1 || q.right > r.right + 1 || q.bottom > r.bottom + 1) spill++; }); });
      const columns = new Set(rects.map((r) => Math.round(r.left))).size;
      const addresses = tiles.map((t) => t.dataset.address).filter(Boolean);
      return { count: tiles.length, overlaps, spill, columns, duplicates: addresses.length - new Set(addresses).size, width: Math.round(rects[0]?.width ?? 0), taken: addresses.length };
    })())`));
    check(`${label} pack grid: no tile overlaps another`, g.overlaps === 0, `${g.overlaps} overlaps in ${g.count} tiles`);
    check(`${label} pack grid: no caption or price runs outside its tile`, g.spill === 0, `${g.spill} spills`);
    check(`${label} pack grid: no card appears twice`, g.duplicates === 0 && g.taken > 0, `${g.duplicates} duplicates of ${g.taken}`);
    const wantColumns = w >= 1280 ? 4 : 2;
    check(`${label} pack grid: ${wantColumns} or more columns`, g.columns >= wantColumns, `${g.columns} columns, tiles ${g.width}px wide`);
  }
}

// Moving between screens inside the app (client-side navigation) logs nothing either: header link, footer link, back.
consoleErrors.length = 0;
await send("Page.navigate", { url: BASE });
await waitFor(`!!document.querySelector(".pack-title")`, 45000);
await sleep(1500);
for (const href of ["/cards", "/terms", "/"]) {
  await js(`document.querySelector('a[href="${href}"]')?.click()`);
  await sleep(2500);
}
check("client navigation between screens: no console warning or error", consoleErrors.length === 0, consoleErrors.slice(0, 2).join(" | "));

// Screens with a bar fixed to the bottom (Rip, Reclaim, Borrow and trade): scrolled to the end, the last element of the
// page must sit above the bar, at both sizes. The pack screen needs no wallet. A Card on loan opens without one too (its
// buttons are disabled): pass its address as LOAN_CARD. The owned Card screen and the borrow dialog need a wallet that
// holds a Card, so they are checked by hand.
// The sizes a screen with a pinned bar is checked at: the end of the page must clear the bar at each.
const BAR_SIZES = [[390, 844, true, "390x844"], [1280, 720, false, "1280x720"], [1440, 900, false, "1440x900"], [1500, 940, false, "1500x940"], [1536, 864, false, "1536x864"], [1920, 1080, false, "1920x1080"]];
const screens = [];
if (packs.packs?.[0]) screens.push(["pack screen", `/packs/${packs.packs[0].code}`]);
if (process.env.LOAN_CARD) screens.push(["Card on loan", `/cards/${process.env.LOAN_CARD}`]);
for (const [w, h, mobile, label] of BAR_SIZES) {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile });
  for (const [name, path] of screens) {
    await send("Page.navigate", { url: `${BASE}${path}` });
    const ready = await waitFor(`!!document.querySelector(".pinned-bar") && document.body.innerText.length > 80`);
    check(`${label} ${name}: has its pinned bar`, ready);
    if (!ready) continue;
    await sleep(2500);
    // The page's bottom padding must be at least the bar's height. (The pack screen loads more cards as its end comes into
    // view and never ends, so its end cannot be scrolled to; a Card screen is also scrolled to its end and measured.)
    const pad = JSON.parse(await js(`JSON.stringify({ padding: parseFloat(getComputedStyle(document.body).paddingBottom), bar: document.querySelector(".pinned-bar").getBoundingClientRect().height, fixed: getComputedStyle(document.querySelector(".pinned-bar")).position === "fixed" })`));
    check(`${label} ${name}: the page's bottom padding is at least the bar's height`, !pad.fixed || pad.padding >= pad.bar, `${pad.padding}px for a ${pad.bar}px bar`);
    if (w >= 900) {
      const fixedBands = await js(`[...document.querySelectorAll("body *")].filter(el =>
        getComputedStyle(el).position === "fixed" && el.getBoundingClientRect().width > 0 &&
        el.getBoundingClientRect().height > 0 && !el.closest("dialog, nextjs-portal")
      ).map(el => el.className || el.tagName)`);
      if (name === "pack screen") {
        check(`${label} ${name}: only the Rip bar stays fixed on desktop`,
          fixedBands.length === 1 && fixedBands[0] === "pinned-bar rip-bar", fixedBands.join(", "));
      } else {
        check(`${label} ${name}: nothing fixed covers the page on a wide window`, fixedBands.length === 0, fixedBands.join(", "));
      }
    }
    if (name === "pack screen") continue;
    await js(`window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" })`);
    await sleep(600);
    const m = JSON.parse(await js(`JSON.stringify({ scrolled: Math.round(scrollY), height: document.documentElement.scrollHeight, view: innerHeight, bar: document.querySelector(".pinned-bar").getBoundingClientRect().top, barBottom: document.querySelector(".pinned-bar").getBoundingClientRect().bottom, fixed: getComputedStyle(document.querySelector(".pinned-bar")).position === "fixed", foot: document.querySelector(".site-foot")?.getBoundingClientRect().bottom ?? null, footTop: document.querySelector(".site-foot")?.getBoundingClientRect().top ?? null })`));
    const gap = Math.round(m.fixed ? m.bar - m.foot : m.footTop - m.barBottom);
    check(`${label} ${name}: the end of the page clears the bar`, gap >= 12, `${gap}px between the footer and the bar (scrolled ${m.scrolled} of ${m.height - m.view})`);
  }
}

if (process.env.WITH_WALLET) {
  const ok = (name, cond, detail) => check(name, Boolean(cond), detail);
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await send("Page.navigate", { url: BASE });
  ok("wallet: the first screen loads", await waitFor(`!!document.querySelector(".pack-title")`));
  // the header shows a placeholder wallet until the page has hydrated and found no saved wallet
  ok("wallet: the page hydrates with a Connect wallet button", await waitFor(`${hydrated(".site-header .btn.chip")} && /Connect wallet/.test(document.querySelector(".site-header")?.innerText ?? "")`, 45000));
  // a throwaway demo wallet, created in this profile's storage by the app itself, with its starter funds
  await js(`document.querySelector(".site-header .btn.chip").click()`);
  ok("wallet: Connect wallet offers the demo wallet", await waitFor(`!!document.querySelector("dialog[open] .btn.secondary")`));
  await js(`[...document.querySelectorAll("dialog[open] .btn")].find((b) => b.textContent.includes("demo wallet")).click()`);
  // The footer no longer shows the balance, so funds are read from the account dialog's USDC balance, opened from the menu.
  const usdcInAccount = async () => {
    await js(`document.querySelector(".site-header .btn.chip").click()`);
    if (!(await waitFor(`!!document.querySelector('[role="menuitem"]')`, 3000))) return false;
    await js(`[...document.querySelectorAll('[role="menuitem"]')].find((i) => i.textContent === "Balance and funds").click()`);
    if (!(await waitFor(`!!document.querySelector("dialog[open] .account-balance")`, 5000))) return false;
    const funded = await js(`/[$][1-9]/.test(document.querySelector("dialog[open] .account-balance .stat-value").textContent)`);
    await key("Escape", 27);
    await waitFor(`document.querySelectorAll("dialog[open]").length === 0`, 3000);
    return funded;
  };
  let funded = false;
  for (const t0 = Date.now(); !funded && Date.now() - t0 < 90000; ) {
    await sleep(2000);
    funded = await usdcInAccount();
  }
  ok("wallet: the demo wallet gets starter funds", funded);
  // the connected wallet's button opens a small menu under it (not a dialog): Your Cards, Copy address, Balance and funds, Disconnect
  const pill = `document.querySelector(".site-header .btn.chip")`;
  const menuState = `JSON.stringify({ open: !!document.querySelector('[role="menu"]'), dialog: document.querySelectorAll("dialog[open]").length, items: [...document.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent), expanded: ${pill}.getAttribute("aria-expanded"), pillFocused: document.activeElement === ${pill}, navVisible: !!document.querySelector('.tabbar a[href="/cards"]')?.offsetParent })`;
  const menu = async () => JSON.parse(await js(menuState));
  let m = await menu();
  ok("wallet: on a phone the tab bar shows Your Cards", m.navVisible, JSON.stringify(m));
  await js(`${pill}.click()`);
  await sleep(300);
  m = await menu();
  ok("wallet: its button opens a menu under it, not a dialog", m.open && m.dialog === 0 && m.expanded === "true", JSON.stringify(m));
  ok("wallet: the menu holds Your Cards, Copy address, Balance and funds and Disconnect", m.items.join("|") === "Your Cards|Copy address|Balance and funds|Disconnect", JSON.stringify(m));
  await shot(`account-menu-wallet.png`);
  await key("Escape", 27);
  await waitFor(`!document.querySelector('[role="menu"]')`, 3000);
  m = await menu();
  ok("wallet: Escape closes the menu and gives focus back to the button", !m.open && m.expanded === "false" && m.pillFocused, JSON.stringify(m));
  await js(`${pill}.click()`);
  await sleep(200);
  await click(10, 700);
  ok("wallet: a tap outside closes the menu", await waitFor(`!document.querySelector('[role="menu"]')`, 3000));
  await js(`${pill}.click()`);
  await sleep(200);
  await js(`[...document.querySelectorAll('[role="menuitem"]')].find((i) => i.textContent === "Balance and funds").click()`);
  const funds = await waitFor(`!!document.querySelector("dialog[open] .account")`, 8000);
  ok("wallet: Balance and funds opens the account dialog and closes the menu", funds && (await waitFor(`!document.querySelector('[role="menu"]')`, 3000)));
  if (funds) {
    await key("Escape", 27);
    ok("wallet: Escape closes the account dialog", await waitFor(`document.querySelectorAll("dialog[open]").length === 0`, 5000));
  }
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(400);
  ok("wallet: on a wide screen the navbar shows Your Cards", (await menu()).navVisible);
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(300);
  await js(`localStorage.removeItem("card-margin:guide-seen")`);
  await js(`document.querySelector(".carousel-viewport").focus()`);
  await js(`document.querySelector(".btn.rip").click()`);
  // the first purchase on this device shows the guide before any approval: step through to the end and carry on
  ok("wallet: the first purchase shows the guide", await waitFor(`!!document.querySelector("dialog[open] .story-next")`));
  for (let i = 0; i < 5; i++) await js(`document.querySelector("dialog[open] .story-next").click()`);
  ok("wallet: the last step offers Got it to carry on with the purchase", await waitFor(`document.querySelector("dialog[open] .story-next")?.textContent === "Got it"`));
  await js(`document.querySelector("dialog[open] .story-next").click()`);
  const landed = await waitFor(`location.pathname.startsWith("/cards/") && !!document.querySelector(".pinned-bar")`, 120000);
  ok("wallet: a rip lands on the owned Card screen", landed);
  if (landed) {
    for (const [w, h, mobile, label] of BAR_SIZES) {
      await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile });
      await sleep(1500);
      const pad = JSON.parse(await js(`JSON.stringify({ padding: parseFloat(getComputedStyle(document.body).paddingBottom), bar: document.querySelector(".pinned-bar").getBoundingClientRect().height, fixed: getComputedStyle(document.querySelector(".pinned-bar")).position === "fixed" })`));
      ok(`${label} owned Card: the page's bottom padding is at least the bar's height`, !pad.fixed || pad.padding >= pad.bar, `${pad.padding}px for a ${pad.bar}px bar`);
      for (let last = -1, i = 0; i < 20; i++) {
        await js(`window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" })`);
        await sleep(600);
        const h = await js(`document.documentElement.scrollHeight`);
        if (h === last) break;
        last = h;
      }
      const gap = await js(`(() => { const b = document.querySelector(".pinned-bar"); const f = document.querySelector(".site-foot").getBoundingClientRect(); const r = b.getBoundingClientRect(); return getComputedStyle(b).position === "fixed" ? Math.round(r.top - f.bottom) : Math.round(f.top - r.bottom); })()`);
      ok(`${label} owned Card: the end of the page clears the bar`, gap >= 12, `${gap}px`);
      await js(`window.scrollTo({ top: 0, behavior: "instant" })`);
      // the trade ticket: Perps (Predictions soon), three markets with a price, the chart, the amount, leverage on 3x,
      // the order's numbers, Long and Short pinned inside the window, and Back returns to the Card
      await js(`[...document.querySelectorAll("button")].find((b) => b.textContent.includes("Borrow and trade")).click()`);
      const open = await waitFor(`!!document.querySelector(".ticket .ticket-bar")`);
      ok(`${label} trade ticket: opens`, open);
      if (open) {
        const live = await waitFor(`[...document.querySelectorAll(".ticket .market-chip")].every((c) => /\\$/.test(c.innerText)) && ![...document.querySelectorAll(".ticket .stat-tile")].some((t) => /…/.test(t.innerText))`, 25000);
        await sleep(800);
        const t = JSON.parse(await js(`JSON.stringify({
          perps: !![...document.querySelectorAll(".ticket .seg-c")].find((b) => b.textContent === "Perps" && b.getAttribute("aria-pressed") === "true"),
          predictions: !![...document.querySelectorAll(".ticket .seg-c")].find((b) => b.textContent === "Predictions" && !b.disabled && b.getAttribute("aria-pressed") === "false"),
          markets: document.querySelectorAll(".ticket .market-chip").length,
          leverage: [...document.querySelectorAll('.ticket fieldset[aria-label="Leverage"] .seg-c[aria-pressed="true"]')].map((b) => b.textContent).join(),
          labels: [...document.querySelectorAll(".ticket .stat-label")].map((l) => l.firstChild?.textContent ?? ""),
          chart: !!document.querySelector(".ticket .ticket-chart svg"),
          actions: [...document.querySelectorAll(".ticket .ticket-actions button")].map((b) => b.textContent),
          barBottom: Math.round(document.querySelector(".ticket-bar").getBoundingClientRect().bottom),
          vh: innerHeight,
          caps: !!document.querySelector(".ticket .stat-label .info-btn")
        })`));
        ok(`${label} trade ticket: Perps chosen by default and Predictions offered, not marked Soon`, t.perps && t.predictions);
        ok(`${label} trade ticket: three markets with live prices, a chart and the order's numbers`, live && t.markets === 3 && t.chart && ["Size", "Entry price", "Liquidation price", "Fee", "Repay by"].every((l) => t.labels.includes(l)), t.labels.join(", "));
        ok(`${label} trade ticket: opens on 3x`, t.leverage === "3x", t.leverage);
        ok(`${label} trade ticket: Long and Short are the two actions, pinned inside the window on a phone and ending the panel on a wide window`, t.actions.join() === "Long,Short" && (t.barBottom <= t.vh || (await js(`getComputedStyle(document.querySelector(".ticket-bar")).position`)) === "static"), `bar bottom ${t.barBottom} of ${t.vh}`);
        await js(`window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" })`);
        await sleep(500);
        const clear = await js(`(() => { const b = document.querySelector(".ticket-bar"); const f = document.querySelector(".site-foot").getBoundingClientRect(); const r = b.getBoundingClientRect(); return getComputedStyle(b).position === "fixed" ? Math.round(r.top - f.bottom) : Math.round(f.top - r.bottom); })()`);
        ok(`${label} trade ticket: the end of the page clears the bar`, clear >= 12, `${clear}px`);
        await js(`window.scrollTo({ top: 0, behavior: "instant" })`);
        await js(`document.querySelector(".ticket .back-arrow").click()`);
        ok(`${label} trade ticket: Back returns to the Card`, await waitFor(`!document.querySelector(".ticket") && !!document.querySelector(".card-title")`, 8000));
      }
    }
  }
}

chromium.stop();
console.log(failed ? `${failed} check(s) FAILED` : "all dialog checks passed");
process.exit(failed ? 1 : 0);
