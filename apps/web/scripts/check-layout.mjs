// A real-browser layout check at phone sizes. Every screen is loaded at 360x640, 393x852, 412x915 and 430x932, at the
// default text size and with the root font size at 120%, and fails when:
//   - the page scrolls sideways;
//   - an element's box extends past the tile (bordered or filled box) it sits in, or text spills out of its own box;
//   - two text boxes overlap;
//   - something sits under the pinned bar at the end of the page;
//   - a pack's size follows vh, dvh or lvh (the address bar hiding on a phone would move it); only svh and width are allowed.
//
//   BASE_URL=http://localhost:3112 [SHOT_DIR=<folder>] [ONLY=<names>] [SIZES=412x915,360x640] node scripts/check-layout.mjs
//
// ONLY limits the run: screen names from the list below (a part of a name is enough), "sent" (Your Cards as the server
// sends it), "wallet" (the screens that need a wallet), "routes", or "rip-scroll". SIZES limits the window sizes.
//
// Starts its own headless Chromium; the dev server must already be running. The screens that need a Card or a Loan are the
// dev pages (/dev/screens/*, /dev/forfeit/*, /dev/reveal) with fixed data; Your Cards empty, the dialogs and the guide use a
// throwaway demo wallet created in the script's own profile. Exits 1 if any check fails.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startChromium } from "./cdp.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:3112";
const SHOTS = process.env.SHOT_DIR;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

// its own browser on a free port, with a profile that is removed when the script ends (see startChromium)
const chromium = await startChromium({ name: "layout" });

let renderLoops = 0;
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
          // A component that sets its own state in an effect it then reruns (React's "Maximum update depth exceeded"): the screen
          // can look right while it never settles. The real-route prediction quote did this until 2026-11-27.
          if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error" && m.params.args.some((a) => String(a.value ?? a.description ?? "").includes("Maximum update depth"))) renderLoops++;
          if (m.id && pending.has(m.id)) {
            const { resolve, reject } = pending.get(m.id);
            pending.delete(m.id);
            m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
          }
        });
        return (method, params = {}) => new Promise((resolve, reject) => { const i = ++id; pending.set(i, { resolve, reject }); ws.send(JSON.stringify({ id: i, method, params })); });
      }
    } catch {}
    await sleep(250);
  }
  throw new Error("could not reach Chromium");
}
const send = await connect();
await send("Runtime.enable");
const js = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};
const waitFor = async (expression, timeout = 20000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await js(expression).catch(() => false)) return true;
    await sleep(150);
  }
  return false;
};
const shot = async (name) => {
  if (!SHOTS) return;
  const r = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, name), Buffer.from(r.data, "base64"));
};

/** Runs in the page: every layout problem it can see, as short strings. */
const ANALYSE = `(() => {
  const issues = [];
  const doc = document.documentElement;
  const vw = doc.clientWidth;
  const label = (el) => {
    const t = (el.innerText || el.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 28);
    const cls = typeof el.className === "string" ? el.className.trim().split(/\\s+/).slice(0, 2).join(".") : "";
    return el.tagName.toLowerCase() + (cls ? "." + cls : "") + (t ? ' "' + t + '"' : "");
  };
  if (doc.scrollWidth > vw + 1) issues.push("page scrolls sideways (" + doc.scrollWidth + " > " + vw + ")");

  // With a dialog or the account menu open, only it is on top: the page behind it is not looked at (the menu is an opaque
  // dropdown over the page, not a dialog, since the header's wallet menu).
  const dialog = document.querySelector("dialog[open]") ?? document.querySelector('.account-menu [role="menu"]:not(.closing)');
  const root = dialog ?? document.body;
  const shown = (el) => {
    const s = getComputedStyle(el);
    if (s.display === "none" || s.visibility === "hidden" || Number(s.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && !el.closest('[aria-hidden="true"], .visually-hidden, dialog:not([open])');
  };
  const isTile = (el) => {
    const s = getComputedStyle(el);
    const border = ["Top", "Right", "Bottom", "Left"].some((side) => parseFloat(s["border" + side + "Width"]) > 0 && s["border" + side + "Style"] !== "none");
    const bg = s.backgroundColor;
    const filled = bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent";
    return (border || filled) && el !== document.body && el !== doc;
  };
  const scroller = (el) => /(auto|scroll)/.test(getComputedStyle(el).overflowX + getComputedStyle(el).overflowY);

  // 1. a child's box past the tile it sits in; text spilling out of its own tile
  for (const el of root.querySelectorAll("*")) {
    if (!shown(el)) continue;
    const s = getComputedStyle(el);
    if (s.position === "fixed" || el.closest("dialog:not([open])")) continue;
    const parent = el.parentElement;
    if (parent && parent !== document.body && isTile(parent) && !scroller(parent) && !el.closest("[data-layout-ok]")) {
      const pr = parent.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const t = 1.5;
      const ps = getComputedStyle(parent);
      const inner = {
        left: pr.left + (parseFloat(ps.borderLeftWidth) || 0) - t,
        right: pr.right - (parseFloat(ps.borderRightWidth) || 0) + t,
        top: pr.top - t,
        bottom: pr.bottom + t,
      };
      if (r.left < inner.left || r.right > inner.right || r.top < inner.top || r.bottom > inner.bottom) {
        issues.push("past its tile: " + label(el) + " in " + label(parent));
      }
    }
    if (isTile(el) && !scroller(el) && !/ellipsis/.test(s.textOverflow) && !(s.webkitLineClamp && s.webkitLineClamp !== "none")) {
      if (s.overflowX === "visible" && el.scrollWidth > el.clientWidth + 1) issues.push("text spills out of: " + label(el));
    }
  }

  // 2. two text boxes that overlap (a fixed bar over scrolled content is not an overlap)
  const texts = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.nodeValue.trim()) continue;
    const el = n.parentElement;
    if (!el || ["SCRIPT", "STYLE", "NOSCRIPT"].includes(el.tagName) || !shown(el)) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    const fixed = !!el.closest(".pinned-bar") || getComputedStyle(el).position === "fixed";
    for (const r0 of range.getClientRects()) {
      // Text clipped away by an ancestor (a line clamp, an ellipsis) is not on screen: only the visible part counts.
      let r = { left: r0.left, right: r0.right, top: r0.top, bottom: r0.bottom, width: r0.width, height: r0.height };
      for (let a = el; a && a !== document.body && r.width > 0 && r.height > 0; a = a.parentElement) {
        const as = getComputedStyle(a);
        if (as.overflowX === "visible" && as.overflowY === "visible") continue;
        const ar = a.getBoundingClientRect();
        const left = Math.max(r.left, ar.left), right = Math.min(r.right, ar.right), top = Math.max(r.top, ar.top), bottom = Math.min(r.bottom, ar.bottom);
        r = { left, right, top, bottom, width: right - left, height: bottom - top };
      }
      // A text rectangle is the font's whole content area, taller than the glyphs: the overlap that matters is the glyphs'.
      const trim = r.height * 0.18;
      if (r.width > 1 && r.height > 1) texts.push({ n, el, fixed, left: r.left, right: r.right, top: r.top + trim, bottom: r.bottom - trim });
    }
  }
  const seen = new Set();
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      const a = texts[i];
      const b = texts[j];
      if (a.n === b.n || a.fixed !== b.fixed) continue;
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w > 2 && h > 3) {
        const key = label(a.el) + " | " + label(b.el);
        if (!seen.has(key)) { seen.add(key); issues.push("text overlaps text: " + key); }
      }
    }
  }
  return JSON.stringify(issues);
})()`;

/** At the end of the page, nothing may sit under the pinned bar. */
const UNDER_BAR = `(() => {
  window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
  const bar = [...document.querySelectorAll(".pinned-bar")].find((b) => getComputedStyle(b).position === "fixed" && b.getBoundingClientRect().height > 0);
  if (!bar) return JSON.stringify([]);
  const b = bar.getBoundingClientRect();
  const out = [];
  for (const el of document.body.querySelectorAll("a, button, p, h1, h2, h3, span, li, label, input")) {
    if (bar.contains(el) || el.closest("dialog") || !el.getClientRects().length) continue;
    const s = getComputedStyle(el);
    if (s.position === "fixed" || s.display === "none" || s.visibility === "hidden" || !(el.innerText || "").trim() && el.tagName !== "INPUT") continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && r.bottom > b.top + 1 && r.top < b.bottom && r.top < b.top + 1) {
      out.push("under the pinned bar at the end: " + (el.innerText || el.tagName).trim().replace(/\\s+/g, " ").slice(0, 30));
    }
  }
  return JSON.stringify([...new Set(out)]);
})()`;

/**
 * The system's enlarged text, as Android applies it: every element's font size, whatever unit it was set in, times 1.2.
 * It scales what is on screen when it runs, so it is run again once a screen has drawn what is measured: what an earlier
 * run set is taken off first, and the result is 1.2 times the page's own sizes however often it runs.
 */
const SCALE_TEXT = `(() => {
  const own = (window.__ownFontSize ??= new Map());
  for (const [el, [value, priority]] of own) {
    if (value) el.style.setProperty("font-size", value, priority);
    else el.style.removeProperty("font-size");
  }
  own.clear();
  const all = [document.documentElement, ...document.body.querySelectorAll("*")];
  const sizes = all.map((el) => parseFloat(getComputedStyle(el).fontSize));
  all.forEach((el, i) => {
    own.set(el, [el.style.getPropertyValue("font-size"), el.style.getPropertyPriority("font-size")]);
    el.style.setProperty("font-size", sizes[i] * 1.2 + "px", "important");
  });
})()`;

const packs = await (await fetch(`${BASE}/api/packs`)).json();
const firstPack = (packs.packs ?? packs)[0]?.code;

// ONLY="owned,home" limits the screens; INJECT_CSS adds a stylesheet after load (to show the check catches a regression).
const ONLY = process.env.ONLY?.split(",");
const INJECT_CSS = process.env.INJECT_CSS;
const SCREENS_ALL = [
  ["home", "/"],
  ["pack page", `/packs/${firstPack}`],
  ["owned Card", "/dev/screens/owned"],
  ["trade ticket", "/dev/screens/ticket"],
  ["Predictions: list", "/dev/screens/predict-list"],
  ["Predictions: event", "/dev/screens/predict-event"],
  ["Predictions: strikes", "/dev/screens/predict-strikes"],
  ["Predictions: loading", "/dev/screens/predict-loading"],
  ["Predictions: no market fits", "/dev/screens/predict-none"],
  ["Predictions: moved price", "/dev/screens/predict-moved"],
  ["Predictions: quoted figures", "/dev/screens/predict-quote"],
  ["Predictions: no quote", "/dev/screens/predict-noquote"],
  ["bet Card: placing", "/dev/predict/placing"],
  ["bet Card: unfilled", "/dev/predict/unfilled"],
  ["bet Card: open", "/dev/predict/open"],
  ["bet Card: loss", "/dev/predict/loss"],
  ["bet Card: waiting", "/dev/predict/waiting"],
  ["bet Card: won, claim", "/dev/predict/won"],
  ["bet Card: paid", "/dev/predict/paid"],
  ["bet Card: lost", "/dev/predict/lost"],
  ["bet Card: cancelled", "/dev/predict/cancelled"],
  ["bet Card: not placed", "/dev/predict/failed"],
  ["bet Card: simulated, open", "/dev/predict/open?sim"],
  ["bet Card: simulated, won", "/dev/predict/won?sim"],
  ["bet Card: simulated, claimed", "/dev/predict/paid?sim"],
  ["sale question", "/dev/screens/sale-confirm"],
  ["sold, with a bet", "/dev/screens/sold?bet"],
  ["live Card, long", "/dev/forfeit/live"],
  ["live Card, short", "/dev/forfeit/short"],
  ["live Card, overdue", "/dev/forfeit/overdue"],
  ["closed: sold", "/dev/forfeit/sold"],
  ["closed: repaid", "/dev/forfeit/repaid"],
  ["closed: ours", "/dev/forfeit/ours"],
  ["Your Cards", "/dev/screens/yours"],
  ["loading skeletons", "/dev/screens/skeletons"],
  ["Terms", "/terms"],
  ["Reveal", "/dev/reveal"],
];
const SCREENS = ONLY ? SCREENS_ALL.filter(([n]) => ONLY.some((o) => n.includes(o))) : SCREENS_ALL;
const SIZES = process.env.SIZES
  ? process.env.SIZES.split(",").map((size) => size.split("x").map(Number))
  : [[360, 640], [393, 852], [412, 915], [430, 932]];
const MODES = [["default text", "100%"], ["root font 120%", "120%"], ["text 120%", "text"]];

let failed = 0;
const report = (ok, name, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};
/** Nothing on the page is still being read: no skeleton stands in for content. */
const NOT_BUSY = `!document.querySelector('[aria-busy="true"]')`;
/**
 * The app has started on this page: the header's wallet control is the real one, no longer the one the server holds in its
 * place. Until then the page is what the server sent, and a screen the app draws (every dev screen) is not there yet.
 */
const APP_STARTED = `!document.querySelector(".site-header .header-hold")`;
/** Whether the app had started on the page `open` loaded last, within a minute of its load. */
let appStarted = true;
const NOT_STARTED = "the app had not started a minute after the page loaded: what was measured is the server's page";

async function open(path, w, h, scale) {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: true });
  await send("Page.navigate", { url: BASE + path });
  await sleep(300);
  await waitFor(`document.readyState === "complete" && document.body.innerText.length > 20`);
  // a screen without the header (the Reveal) has no such sign: it is taken as started once ten seconds show no header
  appStarted = !(await waitFor(`!!document.querySelector(".site-header")`, 10000)) || (await waitFor(APP_STARTED, 60000));
  if (scale === "text") await js(SCALE_TEXT);
  else await js(`document.documentElement.style.fontSize = ${JSON.stringify(scale)}`);
  if (INJECT_CSS) await js(`(() => { const s = document.createElement("style"); s.textContent = ${JSON.stringify(INJECT_CSS)}; document.head.append(s); })()`);
  await sleep(1800);
}

/**
 * What is measured is on screen: its fonts are loaded and, in the enlarged-text mode, its text is enlarged now. `open`
 * enlarges what the page shows when it has loaded; a screen draws more after that (the app's own screens, a dialog, a step),
 * and until 2026-11-29 that was measured at its default size.
 */
async function drawn(scale) {
  await js(`document.fonts.ready.then(() => 1)`);
  if (scale === "text") await js(SCALE_TEXT);
  await js(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))`);
}

for (const [mode, scale] of MODES) {
  for (const [w, h] of SIZES) {
    for (const [name, path] of SCREENS) {
      renderLoops = 0;
      await open(path, w, h, scale);
      await drawn(scale);
      const issues = [...JSON.parse(await js(ANALYSE)), ...JSON.parse(await js(UNDER_BAR))];
      if (!appStarted) issues.unshift(NOT_STARTED);
      if (renderLoops > 0) issues.push("the screen never settles: an effect keeps setting its own state (see the browser console)");
      report(issues.length === 0, `${w}x${h}, ${mode}: ${name}`, issues.slice(0, 4).join("; "));
      if (issues.length && SHOTS) await shot(`layout-${name.replace(/[^a-z]+/gi, "-")}-${w}x${h}-${scale}.png`);
    }
  }
}

// On a wide window everything needed to decide and act is in view without scrolling (round 19, "B · The question"): the question,
// the answer keys, the amount, the receipt (what it pays, the fee and the Repay by line) and Place bet in the pinned bar.
if (!ONLY || ONLY.some((o) => "Predictions".includes(o) || o.includes("Predictions"))) {
  for (const [w, h] of [[1440, 900], [1280, 800]]) {
    for (const page of ["predict-event", "predict-quote"]) {
      await open(`/dev/screens/${page}`, w, h, "100%");
      const found = JSON.parse(await js(`(() => {
        const panel = document.querySelector(".predict-detail");
        if (!panel) return JSON.stringify({ missing: "event panel" });
        // the amount appears only once a side is picked (phone test 2026-11-26, defect 8)
        const picked = !!panel.querySelector(".answer-key.on");
        const need = [".predict-question", ".answer-keys", ...(picked ? [".amount-row"] : []), ".receipt-big", ".receipt-line", ".place-bet"];
        const out = [];
        for (const sel of need) {
          const el = sel === ".place-bet" ? document.querySelector(sel) : panel.querySelector(sel);
          if (!el) { out.push(sel + " missing"); continue; }
          const r = el.getBoundingClientRect();
          if (r.top < 0 || r.bottom > innerHeight) out.push(sel + " out of view (" + Math.round(r.top) + " to " + Math.round(r.bottom) + " of " + innerHeight + ")");
        }
        return JSON.stringify(out);
      })()`));
      const issues = Array.isArray(found) ? found : [found.missing];
      report(issues.length === 0, `${w}x${h}: ${page} panel is wholly in view`, issues.join("; "));
    }
  }
}

// After a chip switch the fan stands at its settled spacing at once: a drag that comes back to the same pack must not move the
// neighbours (Ailton, 2026-11-26: "when I change to a pack type, the packs are all close together, but then when I drag one of
// them, they split").
if (!ONLY || ONLY.includes("chips")) {
  const GAP = `(() => {
    const xs = [...document.querySelectorAll(".carousel-item")].map((e) => Number(/translate3d\\(([-\\d.]+)px/.exec(e.style.transform)?.[1] ?? NaN));
    const sel = xs.findIndex((x) => Math.abs(x) < 1);
    const next = xs[sel + 1] ?? xs[sel - 1];
    return sel < 0 || next === undefined ? -1 : Math.round(Math.abs(next) * 10) / 10;
  })()`;
  const mouse = (type, x, y) => send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
  // 1900 is Ailton's desktop width, where the bunching showed on every switch.
  for (const [w, h] of [[1900, 1000], [1440, 900], [390, 844]]) {
    await open("/", w, h, "100%");
    // a desktop is not a phone: no touch emulation at desktop widths
    if (w > 1000) {
      await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await send("Page.reload", {});
      await sleep(1500);
    }
    await waitFor(`document.querySelectorAll(".btn.chip[data-chip]").length > 2 && !!document.querySelector(".carousel-item")`, 60000);
    const chips = JSON.parse(await js(`JSON.stringify([...document.querySelectorAll(".btn.chip[data-chip]")].map((c) => c.dataset.chip))`));
    for (const chip of [...chips.filter((c) => c !== "all").slice(0, 4), "all"]) {
      // Every frame after the switch is sampled: the fan must stand at its settled spacing in each, never a frame bunched.
      await js(`(() => {
        window.__gaps = [];
        const t0 = performance.now();
        const gap = ${GAP.replace(/`/g, "")};
        document.querySelector('.btn.chip[data-chip="${chip}"]').click();
        const tick = () => {
          window.__gaps.push(${GAP});
          if (performance.now() - t0 < 1200) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        return gap;
      })()`);
      await sleep(1500);
      const before = await js(GAP);
      const frames = JSON.parse(await js("JSON.stringify(window.__gaps)"));
      const off = frames.filter((g) => g > 0 && Math.abs(g - before) > 1);
      report(off.length === 0, `${w}: switching to ${chip}, every frame shows the settled spacing`, off.length ? `${off.length} of ${frames.length} frames at ${[...new Set(off)].join(", ")} px, settled ${before} px` : "");
      const box = JSON.parse(await js(`JSON.stringify((() => { const r = document.querySelector(".carousel-viewport").getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })())`));
      const [cx, cy] = box;
      await mouse("mousePressed", cx, cy);
      for (const dx of [10, 20, 30, 20, 10, 0]) {
        await mouse("mouseMoved", cx + dx, cy);
        await sleep(60);
      }
      await sleep(200);
      await mouse("mouseReleased", cx, cy);
      await sleep(1200);
      const after = await js(GAP);
      report(before > 0 && Math.abs(before - after) <= 1, `${w}: after switching to ${chip}, the fan's spacing does not change on a drag`, `neighbour at ${before} px, after a drag ${after} px`);
    }
  }
}

// Every route shares one header and one page column (Ailton, 2026-11-26): Your Cards stands left of the wallet, and the header's
// and the page column's edges are the same on every route. Needs a wallet, so Your Cards is in the header.
async function checkRoutes() {
  const firstCard = await (async () => {
    await open("/cards", 1440, 900, "100%");
    await waitFor(`!!document.querySelector(".cards-empty, .yours-row")`, 30000);
    return js(`document.querySelector("a.yours-row")?.getAttribute("href") ?? ""`);
  })();
  const ROUTES = [
    "/",
    `/packs/${firstPack}`,
    "/cards",
    ...(firstCard ? [firstCard] : []),
    // a Card's own screen (a devnet Card sold back on 2026-11-26: the Card screen with its result)
    "/cards/8L1nMPC9tUkTzfrjCNDqio5gov5Tiz9CQu7RBXi6FftQ",
    "/terms",
    "/dev/screens/yours",
  ];
  const EDGES = `(() => {
    const h = document.querySelector(".site-header");
    if (!h) return JSON.stringify({ none: true });
    const r = h.getBoundingClientRect();
    const col = h.closest(".page, .packs-screen");
    const cs = col && getComputedStyle(col);
    const cr = col && col.getBoundingClientRect();
    const cards = document.querySelector('.site-header .header-link[href="/cards"]')?.getBoundingClientRect();
    const wallet = document.querySelector(".site-header .account-menu, .site-header > .btn.chip")?.getBoundingClientRect();
    return JSON.stringify({
      left: Math.round(r.left), right: Math.round(r.right),
      colLeft: col ? Math.round(cr.left + parseFloat(cs.paddingLeft)) : null,
      colRight: col ? Math.round(cr.right - parseFloat(cs.paddingRight)) : null,
      cards: cards ? Math.round(cards.left) : null, wallet: wallet ? Math.round(wallet.left) : null,
    });
  })()`;
  for (const [w, h] of [[1440, 900], [1896, 1000]]) {
    let reference;
    for (const route of ROUTES) {
      await open(route, w, h, "100%");
      // a desktop browser, scrollbars and all
      await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await send("Page.reload", {});
      await sleep(800);
      await waitFor(`!!document.querySelector(".site-header")`, 20000);
      await sleep(1200);
      const e = JSON.parse(await js(EDGES));
      if (e.none) {
        report(false, `${w}: ${route} has the shared header`);
        continue;
      }
      report(e.cards !== null && e.wallet !== null && e.cards < e.wallet, `${w}: ${route}: Your Cards stands left of the wallet`, `Your Cards ${e.cards}, wallet ${e.wallet}`);
      report(e.colLeft === e.left && e.colRight === e.right, `${w}: ${route}: the header spans the page column`, `header ${e.left}-${e.right}, column ${e.colLeft}-${e.colRight}`);
      if (route.startsWith("/packs/")) {
        // no spotlight over a pack's own page (Ailton, 2026-11-26 and 27)
        const lit = await js(`[...document.querySelectorAll("*")].filter((el) => [getComputedStyle(el), getComputedStyle(el, "::before"), getComputedStyle(el, "::after")].some((st) => /spot\\.webp/.test(st.backgroundImage))).length`);
        report(lit === 0, `${w}: ${route}: no spotlight over the pack`, `${lit} element(s) paint the spotlight`);
      }
      reference ??= e;
      report(Math.abs(e.left - reference.left) <= 1 && Math.abs(e.right - reference.right) <= 1, `${w}: ${route}: the same edges as the main page`, `${e.left}-${e.right} against ${reference.left}-${reference.right}`);
    }
  }
}

/** A throwaway demo wallet in this profile, made from the header's Connect wallet. */
async function connectDemoWallet() {
  await open("/", 1440, 900, "100%");
  const connected = await js(`!/Connect wallet/.test(document.querySelector(".site-header .btn.chip")?.textContent ?? "Connect wallet")`);
  if (connected) return;
  await js(`document.querySelector(".site-header .btn.chip").click()`);
  await waitFor(`!!document.querySelector("dialog[open]")`);
  await js(`[...document.querySelectorAll("dialog[open] .btn")].find((x) => x.textContent.includes("demo wallet"))?.click()`);
  await waitFor(`!/Connect wallet/.test(document.querySelector(".site-header .btn.chip")?.textContent ?? "Connect wallet")`, 60000);
  await sleep(1500);
}

// Ticket 58 (Seeker, 2026-11-29): the pack page shows its whole pack, top crimp to bottom crimp, above the action block (the price
// line and the Rip button; pinned at the bottom), under the header, with no overlap
// and nothing cropped, at the first screen (no scrolling). Checked with and without a wallet (the wallet has $0: "Need $X more"
// and its price line make the action block taller).
const PACK_FIT_SIZES = [[360, 640], [390, 844], [412, 720], [412, 915], [1440, 900]];
const PACK_FIT_FIXTURES = [
  ["need more", "/dev/screens/pack-page"],
  ["two-line error", "/dev/screens/pack-page-error"],
  ["refusal with offer", "/dev/screens/pack-page-offer"],
];
async function checkPackFitFixtures() {
  for (const scale of ["100%", "120%"]) for (const [state, path] of PACK_FIT_FIXTURES) await checkPackFit(state, path, scale);
}
async function checkPackFit(state, path = `/packs/${firstPack}`, scale = "100%") {
  for (const [w, h] of PACK_FIT_SIZES) {
    await open(path, w, h, scale);
    await waitFor(`!!document.querySelector(".pack-page-art img, .pack-page-art .pack")`);
    if (state === "wallet") await waitFor(`/Need \\$/.test(document.body.innerText)`, 30000);
    await sleep(400);
    const found = JSON.parse(await js(`(() => {
      const visible = (el) => el && el.getBoundingClientRect().height > 0 && getComputedStyle(el).display !== "none";
      const art = document.querySelector(".pack-page-art img, .pack-page-art .pack");
      const action = document.querySelector(".rip-bar");
      const head = document.querySelector(".pack-page .site-header");
      if (!art || !action || !head) return JSON.stringify({ missing: !art ? "pack" : !action ? "action block" : "header" });
      const a = art.getBoundingClientRect(), b = action.getBoundingClientRect(), t = head.getBoundingClientRect();
      // the bar's own top padding is a fade; the box that must stay clear is its first child
      const first = [...action.children].find(visible) ?? action;
      const f = first.getBoundingClientRect();
      const out = [];
      if (a.bottom > f.top + 0.5) out.push("pack bottom " + Math.round(a.bottom) + " reaches the action block at " + Math.round(f.top));
      if (a.top < t.bottom - 0.5) out.push("pack top " + Math.round(a.top) + " is under the header (ends " + Math.round(t.bottom) + ")");
      if (b.bottom > innerHeight + 0.5) out.push("the price line and button end at " + Math.round(b.bottom) + ", below the window (" + innerHeight + ")");
      if (a.bottom > innerHeight) out.push("pack bottom " + Math.round(a.bottom) + " is below the window (" + innerHeight + ")");
      if (a.left < 0 || a.right > innerWidth) out.push("pack is cut at the sides");
      if (a.height < 120) out.push("pack is only " + Math.round(a.height) + "px tall");
      const ratio = a.width / a.height;
      if (Math.abs(ratio - art.naturalWidth / art.naturalHeight) > 0.02 && art.naturalWidth) out.push("pack proportions changed");
      return JSON.stringify(out);
    })()`));
    const issues = Array.isArray(found) ? found : [found.missing + " missing"];
    report(issues.length === 0, `${w}x${h}, ${state}${scale === "100%" ? "" : `, root font ${scale}`}: the whole pack is on the pack page's first screen`, issues.join("; "));
    if (SHOTS) await shot(`packfit-${state.replace(/\W+/g, "-")}-${w}x${h}-${scale}.png`);
  }
}

if (!ONLY || ONLY.includes("rip-scroll")) {
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await open(`/packs/${firstPack}`, w, h, "100%");
    if (!(await waitFor(`!!document.querySelector(".grid-card[data-address]")`))) {
      report(false, `${w}x${h}: the pack's cards load before scrolling`);
      continue;
    }
    const buttonBox = `document.querySelector(".rip-bar .btn.rip")?.getBoundingClientRect().toJSON()`;
    const before = await js(buttonBox);
    await js('window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" })');
    await drawn("100%");
    const after = await js(buttonBox);
    const clear = await js(`document.querySelector(".pack-tabs").getBoundingClientRect().bottom <=
      document.querySelector(".rip-bar").getBoundingClientRect().top + 1`);
    report(before && after && await js("scrollY > 0") && Math.abs(before.top - after.top) < 1 &&
      after.top > h / 2 && after.bottom <= h && clear,
      `${w}x${h}: Rip stays at the bottom while the last cards scroll clear of it`,
      `Rip top ${before?.top} -> ${after?.top}, last cards clear: ${clear}`);
    if (SHOTS) await shot(`rip-scroll-${w}x${h}.png`);
    const connect = await js(`document.querySelector(".site-header .btn.chip")?.textContent === "Connect wallet"`);
    if (connect && after?.height) {
      const point = { x: after.x + after.width / 2, y: after.y + after.height / 2, button: "left", clickCount: 1 };
      await send("Input.dispatchMouseEvent", { type: "mousePressed", ...point });
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point });
      report(await waitFor(`!!document.querySelector("dialog[open]")`, 3000),
        `${w}x${h}: clicking Rip after scrolling opens the wallet dialog`);
    }
  }
}

if (ONLY?.includes("packfit")) {
  await checkPackFitFixtures();
  await checkPackFit("no wallet");
  await connectDemoWallet();
  await checkPackFit("wallet");
}

// Your Cards as the server sends it, before the app has started: the list's skeleton, which every visit shows first. The
// app's scripts are kept from loading, so the screen cannot change under the measurement. In the three-column totals its
// value line was wider than the tile at 120% text (2026-11-29), which no other screen here showed: the skeleton screen of
// the dev pages is drawn by the app, after the text has been enlarged.
async function checkServerSent() {
  await send("Network.enable");
  await send("Network.setBlockedURLs", { urls: ["*.js", "*.js?*"] });
  for (const [w, h] of SIZES) {
    for (const [mode, scale] of MODES) {
      await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: true });
      await send("Page.navigate", { url: `${BASE}/cards` });
      const name = `${w}x${h}, ${mode}: Your Cards, as the server sends it`;
      if (!(await waitFor(`document.readyState === "complete" && !!document.querySelector(".sk-yours .stat-tile")`, 60000))) {
        report(false, name, "the server sent no skeleton of the list");
        continue;
      }
      if (scale !== "text") await js(`document.documentElement.style.fontSize = ${JSON.stringify(scale)}`);
      if (INJECT_CSS) await js(`(() => { const s = document.createElement("style"); s.textContent = ${JSON.stringify(INJECT_CSS)}; document.head.append(s); })()`);
      await drawn(scale);
      const issues = JSON.parse(await js(ANALYSE));
      report(issues.length === 0, name, issues.slice(0, 4).join("; "));
      if (issues.length && SHOTS) await shot(`layout-sent-${w}x${h}-${scale}.png`);
    }
  }
  await send("Network.setBlockedURLs", { urls: [] });
}

// The dialogs and the empty Your Cards need a wallet: a throwaway demo wallet in this profile.
async function checkWalletScreens() {
  for (const [w, h] of SIZES) {
    for (const [mode, scale] of MODES) {
      await open("/", w, h, scale);
      // Connect wallet
      await js(`document.querySelector(".site-header .btn.chip").click()`);
      await waitFor(`!!document.querySelector("dialog[open]")`);
      await sleep(500);
      await drawn(scale);
      let issues = JSON.parse(await js(ANALYSE));
      report(issues.length === 0, `${w}x${h}, ${mode}: Connect wallet dialog`, issues.slice(0, 4).join("; "));
      const created = await js(`(() => { const b = [...document.querySelectorAll("dialog[open] .btn")].find((x) => x.textContent.includes("demo wallet")); if (b) b.click(); return !!b; })()`);
      if (created) await waitFor(`!/Connect wallet/.test(document.querySelector(".site-header .btn.chip")?.textContent ?? "Connect wallet")`, 60000);
      await sleep(1500);
      await open("/cards", w, h, scale);
      // The empty state of a connected wallet, once its list has arrived. Until then the screen is the list's skeleton, which
      // has rows of its own: "a row or the empty state is there" was true before anything had loaded, and on a busy machine
      // the skeleton was measured under this name (2026-11-29).
      if (await waitFor(`!!document.querySelector(".cards-empty .empty-line") && ${NOT_BUSY}`, 60000)) {
        await drawn(scale);
        issues = [...JSON.parse(await js(ANALYSE)), ...JSON.parse(await js(UNDER_BAR))];
        report(issues.length === 0, `${w}x${h}, ${mode}: Your Cards, empty`, issues.slice(0, 4).join("; "));
      } else {
        const shows = await js(`(document.querySelector('[aria-busy="true"]') ? "still the skeleton" : JSON.stringify((document.querySelector("main")?.innerText ?? "").trim().replace(/\\s+/g, " ").slice(0, 60))) + ", wallet button: " + JSON.stringify(document.querySelector(".site-header .btn.chip")?.textContent ?? "")`);
        report(false, `${w}x${h}, ${mode}: Your Cards, empty`, `the wallet's empty list did not arrive in 60 s; the screen shows ${shows}`);
        continue;
      }
      if (scale === "100%") {
        const boxes = [];
        for (const height of [h, h - 65, h - 115]) {
          await open("/cards", w, height, "100%");
          await waitFor(`!!document.querySelector(".empty-pack-50")`, 20000);
          boxes.push(await js(`(() => { const r = document.querySelector(".empty-pack-50").getBoundingClientRect(); return Math.round(r.width * 10) / 10 + "x" + Math.round(r.height * 10) / 10; })()`));
        }
        report(new Set(boxes).size === 1, `${w}: empty Your Cards fan keeps its size as the height goes ${h} to ${h - 115}`, boxes.join(" | "));
        await open("/cards", w, h, scale);
      }
      // account menu
      await js(`document.querySelector(".site-header .btn.chip").click()`);
      if (!(await waitFor(`!!document.querySelector('.account-menu [role="menu"]')`, 8000))) report(false, `${w}x${h}, ${mode}: account menu opens`);
      await sleep(700);
      await drawn(scale);
      issues = JSON.parse(await js(ANALYSE));
      report(issues.length === 0, `${w}x${h}, ${mode}: account menu`, issues.slice(0, 4).join("; "));
      // the guide
      await open("/", w, h, scale);
      await js(`[...document.querySelectorAll("button, a")].find((x) => /How it works/.test(x.textContent))?.click()`);
      if (await waitFor(`!!document.querySelector("dialog[open] .guide")`, 8000)) {
        // Every step is the same height: Next never moves under the thumb (round 19, B · Story).
        const nextAt = [];
        for (let step = 1; step <= 6; step++) {
          await sleep(450);
          await drawn(scale);
          issues = JSON.parse(await js(ANALYSE));
          report(issues.length === 0, `${w}x${h}, ${mode}: guide step ${step}`, issues.slice(0, 4).join("; "));
          nextAt.push(await js(`Math.round(document.querySelector("dialog[open] .story-next")?.getBoundingClientRect().top ?? -1)`));
          await js(`[...document.querySelectorAll(".guide-actions .btn")].find((b) => /Next|Got it/.test(b.textContent))?.click()`);
        }
        report(new Set(nextAt).size === 1, `${w}x${h}, ${mode}: guide's Next stays in place`, nextAt.join(" | "));
      } else report(false, `${w}x${h}, ${mode}: guide opens`);
    }
  }
}

if (ONLY?.includes("sent")) await checkServerSent();
if (ONLY?.includes("wallet")) await checkWalletScreens();
if (ONLY?.includes("routes")) {
  await connectDemoWallet();
  await checkRoutes();
}

if (ONLY) {
  console.log(failed === 0 ? "all layout checks passed" : `${failed} layout check(s) FAILED`);
  process.exit(failed === 0 ? 0 : 1);
}

await checkPackFitFixtures();
await checkPackFit("no wallet");
await checkServerSent();
await checkWalletScreens();

await checkRoutes();
await checkPackFit("wallet");

// The pack page's pack is sized by the room the first screen leaves it (svh, see .pack-stage), so a resize check would move it by
// design. What matters is that it uses the SMALL viewport: vh, dvh and lvh jump when a phone's address bar hides.
{
  const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
  // every rule that styles the stage or its art, in a media query or not
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /\.pack-stage|\.pack-page-art/.test(m[1] ?? ""));
  const block = rules.map((m) => m[2]).join("\n");
  const bad = block.split("\n").filter((line) => /\b\d*\.?\d+(?:d|l)?vh\b/.test(line));
  report(bad.length === 0 && /svh/.test(block), "pack page pack sizes by svh and width only (vh, dvh and lvh jump with the address bar)", bad.map((l) => l.trim()).join("; "));
}

// The home carousel fits the first screen, so its height follows 100svh. svh is the SMALL viewport: on a phone it does not change
// when the address bar hides, so the pack cannot jump (the past bug was a vh size, which does). Resizing a headless window
// cannot show that difference, because it moves svh too: do not turn this back into a resize check. Instead:
//   1. the size rules of the carousel and its pack use no vh, dvh or lvh and no percentage height, anywhere in the chain;
//   2. at one window size, the pack keeps its size when only the text scale changes.
const CAROUSEL = [".carousel", ".carousel-item", ".vault-case", ".vault-pack", ".packs-free .vault-pack", ".pack-img", ".vault-pack .pack-img"];
{
  const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
  const bad = [];
  for (const selector of CAROUSEL) {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    for (const m of css.matchAll(new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`, "g"))) {
      for (const line of (m[1] ?? "").split("\n")) {
        if (/\b\d*\.?\d+(?:d|l)?vh\b/.test(line) || /^\s*(?:min-|max-)?height:\s*[\d.]+%/.test(line)) bad.push(`${selector}: ${line.trim()}`);
      }
    }
  }
  report(
    bad.length === 0,
    "home carousel sizes by svh and width only (svh stays put when a phone's address bar hides; vh, dvh, lvh and % heights do not)",
    bad.join("; "),
  );
}
for (const [w, h] of SIZES) {
  const boxes = [];
  for (const [, scale] of MODES) {
    await open("/", w, h, scale);
    await waitFor(`!!document.querySelector(".carousel img.pack-img, .carousel-viewport img")`);
    await drawn(scale);
    boxes.push(await js(`(() => { const r = document.querySelector(".carousel img.pack-img, .carousel-viewport img").getBoundingClientRect(); return Math.round(r.width * 10) / 10 + "x" + Math.round(r.height * 10) / 10; })()`));
  }
  report(new Set(boxes).size === 1, `${w}x${h}: home carousel pack keeps its size when only the text scale changes`, boxes.join(" | "));
}

console.log(failed === 0 ? "all layout checks passed" : `${failed} layout check(s) FAILED`);
process.exit(failed === 0 ? 0 : 1);
