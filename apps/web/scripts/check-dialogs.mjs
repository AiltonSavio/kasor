// @ts-check
//   BASE_URL=http://localhost:3112 [SHOT_DIR=<folder for screenshots>] [WITH_WALLET=1] node scripts/check-dialogs.mjs
// WITH_WALLET=1 also creates a throwaway devnet demo wallet in the script's own browser profile, takes the starter
// funds, rips one pack, and then checks the owned Card screen and the borrow dialog (needs a funded dev server: the
// drip funder key and a pack that can be ripped). It spends a few dollars of devnet USDC.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BORROW_BUTTON, reporter, requireBaseUrl, startChromium } from "./cdp.mjs";
import { readPackTargets } from "./token-pack-targets.mjs";

const BASE = process.env.WITH_WALLET
  ? requireBaseUrl(process.env.BASE_URL)
  : (process.env.BASE_URL ?? "http://localhost:3112");
const SHOTS = process.env.SHOT_DIR;
/** @param {number} ms */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const chromium = await startChromium({ name: "dialogs" });

/** @type {string[]} */
const consoleErrors = [];
const results = reporter("inline");
const check = results.named;

async function connect() {
  for (let i = 0; i < 40; i++) {
    try {
      const targets = await (await fetch(`${chromium.cdpUrl}/json`)).json();
      const page = targets.find(
        /** @param {{type:string,url:string}} t */ (t) => t.type === "page" && !t.url.startsWith("chrome"),
      );
      if (page) {
        const ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((r) => ws.addEventListener("open", r));
        let id = 0;
        const pending = new Map();
        ws.addEventListener("message", (ev) => {
          const m = JSON.parse(ev.data);
          if (
            m.method === "Runtime.consoleAPICalled" &&
            (m.params.type === "error" || m.params.type === "warning")
          )
            consoleErrors.push(
              `${m.params.type}: ${m.params.args
                .map(
                  /** @param {{value?:unknown,description?:string}} a */ (a) =>
                    a.value ?? a.description ?? "",
                )
                .join(" ")
                .slice(0, 300)}`,
            );
          else if (m.method === "Runtime.exceptionThrown")
            consoleErrors.push(
              `exception: ${(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 300)}`,
            );
          else if (
            m.method === "Log.entryAdded" &&
            (m.params.entry.level === "error" || m.params.entry.level === "warning")
          )
            consoleErrors.push(`${m.params.entry.text.slice(0, 160)} ${m.params.entry.url ?? ""}`);
          if (m.id && pending.has(m.id)) {
            const { resolve, reject } = pending.get(m.id);
            pending.delete(m.id);
            m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
          }
        });
        /** @param {string} method */
        const send = (method, params = {}) =>
          new Promise((resolve, reject) => {
            const i = ++id;
            pending.set(i, { resolve, reject });
            ws.send(JSON.stringify({ id: i, method, params }));
          });
        return send;
      }
    } catch {}
    await sleep(250);
  }
  throw new Error("could not reach Chromium");
}

const send = await connect();
/** @param {string} expression */
const js = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails)
    throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};
/** @param {string} expression */
const waitFor = async (expression, timeout = 15000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await js(expression).catch(() => false)) return true;
    await sleep(150);
  }
  return false;
};
/**
 * @param {string} name
 * @param {string} expression
 */
const must = async (name, expression, timeout = 15000) => {
  const ok = await waitFor(expression, timeout);
  if (!ok) check(name, false, "timed out");
  return ok;
};
// React has attached to a node once it has hydrated: its props are stored on the DOM node. A click before then does nothing.
/** @param {string} selector */
const hydrated = (selector) =>
  `(() => { const e = document.querySelector(${JSON.stringify(selector)}); return !!e && Object.keys(e).some((k) => k.startsWith("__reactProps")); })()`;
/**
 * @param {string} k
 * @param {number} code
 */
const key = async (k, code) => {
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, windowsVirtualKeyCode: code });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, windowsVirtualKeyCode: code });
};
/**
 * @param {number} x
 * @param {number} y
 */
const click = async (x, y) => {
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
};
/** @param {string} name */
const shot = async (name) => {
  if (!SHOTS) return;
  const r = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, name), Buffer.from(r.data, "base64"));
};

const discovery = `!!document.querySelector('.tk-home[data-ready="true"] #tk-q')`;
const PAGE = `(() => {
  const box = (sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(","); };
  return JSON.stringify({ wordmark: box(".wordmark"), pill: box(".topbar .btn.chip"), search: box("#tk-q"), hero: box(".tk-hero"), title: box(".tk-title"), scrollY: Math.round(scrollY) });
})()`;

const OPENERS = {
  "Connect wallet": `document.querySelector(".topbar button[aria-haspopup=dialog]")`,
};

await send("Page.enable");
await send("Runtime.enable");
await send("Log.enable");
/**
 * `actions` is the screen's action bar, which an open info box must stay clear of; `null` for a screen without one.
 * @param {string} screen
 * @param {string} path
 * @param {string} viewport
 * @param {{ actions?: string | null, nearBar?: boolean, expectBelow?: boolean }} [options]
 */
async function checkInfoBoxes(
  screen,
  path,
  viewport,
  { actions = ".pinned-bar", nearBar = false, expectBelow = false } = {},
) {
  const tag = `${viewport} ${screen}`;
  await send("Page.navigate", { url: `${BASE}${path}` });
  const ready = [
    `location.pathname === ${JSON.stringify(path)}`,
    hydrated(".info-btn"),
    actions ? `!!document.querySelector("${actions} button")` : "true",
  ];
  if (screen === "perps") ready.push('!!document.getElementById("ticket-email-note")');
  if (!(await must(`${tag} has info buttons and actions`, ready.join(" && ")))) return;
  await js("document.fonts.ready.then(() => true)");
  const ids = await js(
    `[...document.querySelectorAll(".info-btn")].filter(b => b.getClientRects().length).map(b => b.getAttribute("aria-controls"))`,
  );
  check(`${tag} has a visible info button`, ids.length > 0);
  let openedAbove = false;
  for (const [index, id] of ids.entries()) {
    const box = `document.getElementById(${JSON.stringify(id)})`;
    const trigger = `document.querySelector('[aria-controls="' + CSS.escape(${JSON.stringify(id)}) + '"]')`;
    const label = await js(`(() => {
      const button = ${trigger};
      const bar = document.querySelector("${actions}");
      button.scrollIntoView({ block: "center", behavior: "instant" });
      if (${nearBar} && getComputedStyle(bar).position === "fixed")
        window.scrollBy({ top: button.getBoundingClientRect().bottom - bar.getBoundingClientRect().top + 12, behavior: "instant" });
      button.click();
      return button.getAttribute("aria-label");
    })()`);
    const name = `${tag} ${label}`;
    if (
      !(await must(
        `${name} opens`,
        `${trigger}.getAttribute("aria-expanded") === "true" && ${box}.offsetHeight > 0`,
      ))
    )
      continue;
    await js(`Promise.all(${box}.getAnimations().map(a => a.finished)).then(() => true)`);
    const result = await js(`(() => {
      const pop = ${box};
      const r = pop.getBoundingClientRect(), b = ${trigger}.getBoundingClientRect();
      const bar = ${actions ? `document.querySelector("${actions}").getBoundingClientRect()` : "null"};
      const above = r.bottom <= b.top;
      return {
        fits: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight,
        clear: !bar || r.bottom <= bar.top || r.top >= bar.bottom || r.right <= bar.left || r.left >= bar.right,
        readable: [r.top + 8, r.bottom - 8].every(y =>
          [r.left + 12, r.right - 12].every(x => pop.contains(document.elementFromPoint(x, y)))),
        below: r.top >= b.bottom,
        above
      };
    })()`);
    openedAbove ||= result.above;
    check(
      `${name} is inside the window and clear of the action bar`,
      result.fits && result.clear && result.readable,
      JSON.stringify(result),
    );
    if (expectBelow) check(`${name} still opens below with room to spare`, result.below);
    await shot(`info-${screen}-${index + 1}-${viewport}.png`);
    await key("Escape", 27);
  }
  if (nearBar) check(`${tag} opens above a button near the bar`, openedAbove);
}
const capabilitiesFixture = await send("Page.addScriptToEvaluateOnNewDocument", {
  source: `
  const originalFetch = window.fetch;
  window.fetch = (input, init) => input === "/api/attest/capabilities"
    ? Promise.resolve(Response.json({ borrowing: true, email: true }))
    : originalFetch(input, init);
`,
});
for (const [width, height] of [
  [1440, 900],
  [390, 844],
]) {
  await send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: width < 600,
  });
  const viewport = `${width}x${height}`;
  await checkInfoBoxes("perps", "/dev/screens/ticket", viewport, { nearBar: true });
  // The Card's choices stand in the page, with no action bar to keep clear of (the Card's screen laid out as its sales).
  await checkInfoBoxes("card", "/dev/screens/owned", viewport, { actions: null, expectBelow: true });
  await checkInfoBoxes("loan", "/dev/forfeit/live", viewport, { actions: ".loan-summary .action-bar" });
  await checkInfoBoxes("loan-overdue", "/dev/forfeit/overdue", viewport, {
    actions: ".loan-summary .action-bar",
    expectBelow: true,
  });
}
/**
 * @param {string} tag
 * @param {string} opener
 * @param {boolean} mobile
 */
async function checkDialog(tag, opener, mobile) {
  const before = await js(PAGE);
  await js(`(${opener}).focus()`);
  await js(`(${opener}).click()`);
  const opened = await waitFor(`document.querySelectorAll("dialog[open]").length === 1`);
  check(`${tag}: opens as one modal dialog`, opened);
  if (!opened) return;
  // A phone's sheet slides up: measure where it comes to rest.
  await js(
    `Promise.all(document.querySelector("dialog[open]").getAnimations().map((a) => a.finished)).then(() => true)`,
  );
  await sleep(200);
  const st = JSON.parse(
    await js(`(() => { const d = document.querySelector("dialog[open]"); const r = d.getBoundingClientRect(); const b = d.querySelector(".dialog-body");
      return JSON.stringify({ top: r.top, bottom: r.bottom, left: r.left, right: r.right, vh: innerHeight, vw: innerWidth, modal: d.matches(":modal"), inside: d.contains(document.activeElement), htmlOverflow: getComputedStyle(document.documentElement).overflow, bodyScrolls: b.scrollHeight > b.clientHeight, label: d.getAttribute("aria-label") }); })()`),
  );
  check(`${tag}: is modal and labelled`, st.modal && Boolean(st.label), st.label);
  check(`${tag}: focus starts inside`, st.inside);
  check(
    `${tag}: fits the window`,
    st.top >= 0 && st.bottom <= st.vh + 0.5 && st.left >= 0 && st.right <= st.vw + 0.5,
    `top ${Math.round(st.top)} bottom ${Math.round(st.bottom)} of ${st.vh}${st.bodyScrolls ? ", body scrolls inside" : ""}`,
  );
  if (!mobile) {
    const m = JSON.parse(
      await js(
        `(() => { const r = document.querySelector("dialog[open]").getBoundingClientRect(); return JSON.stringify({ left: r.left, right: r.right, width: r.width, vw: innerWidth }); })()`,
      ),
    );
    const centred = Math.abs(m.left - (m.vw - m.right)) <= 20 && m.width <= 560 && m.left > 0;
    check(
      `${tag}: on a desktop it is a centred modal, not a side panel`,
      centred,
      `${Math.round(m.width)}px wide, ${Math.round(m.left)}px from the left, ${Math.round(m.vw - m.right)}px from the right`,
    );
  }
  check(`${tag}: page behind does not scroll`, st.htmlOverflow === "hidden", `overflow ${st.htmlOverflow}`);
  await shot(`dialog-${tag.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`);
  let stayed = true;
  for (let i = 0; i < 14; i++) {
    await key("Tab", 9);
    stayed &&= await js(`document.querySelector("dialog[open]").contains(document.activeElement)`);
  }
  check(`${tag}: Tab cannot leave the dialog`, stayed);
  const during = await js(PAGE);
  check(
    `${tag}: nothing in the page behind moves while it is open`,
    during === before,
    during === before ? "" : `${before} -> ${during}`,
  );
  await key("Escape", 27);
  const closedByEscape = await waitFor(`document.querySelectorAll("dialog[open]").length === 0`);
  check(`${tag}: Escape closes it`, closedByEscape);
  check(`${tag}: focus goes back to what opened it`, await js(`document.activeElement === (${opener})`));
  check(`${tag}: the page is where it was`, (await js(PAGE)) === before);
  await js(`(${opener}).click()`);
  await waitFor(`document.querySelectorAll("dialog[open]").length === 1`);
  await sleep(700);
  const open1 = await js(`document.querySelectorAll("dialog[open]").length`);
  await click(mobile ? 195 : 40, mobile ? 20 : 40);
  check(
    `${tag}: a click on the backdrop closes it`,
    await waitFor(`document.querySelectorAll("dialog[open]").length === 0`),
    `open before the click: ${open1}`,
  );
  await sleep(300);
  if (mobile) {
    /** @param {number} dy */
    const drag = async (dy) => {
      const y0 = await js(
        `(() => { const r = document.querySelector("dialog[open] .dialog-head").getBoundingClientRect(); return r.top + r.height / 2; })()`,
      );
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 150, y: y0 });
      await send("Input.dispatchMouseEvent", {
        type: "mousePressed",
        x: 150,
        y: y0,
        button: "left",
        clickCount: 1,
      });
      for (let i = 1; i <= 6; i++)
        await send("Input.dispatchMouseEvent", {
          type: "mouseMoved",
          x: 150,
          y: y0 + (dy * i) / 6,
          buttons: 1,
        });
      await sleep(400);
      const moved = await js(`document.querySelector("dialog[open]").style.transform`);
      await send("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x: 150,
        y: y0 + dy,
        button: "left",
        clickCount: 1,
      });
      return moved;
    };
    await js(`(${opener}).click()`);
    await waitFor(`document.querySelectorAll("dialog[open]").length === 1`);
    await sleep(700);
    const moved = await drag(40);
    await sleep(500);
    check(`${tag}: the sheet follows a drag on its heading`, /translateY\(/.test(moved), moved);
    check(
      `${tag}: a short drag snaps back`,
      await js(
        `document.querySelectorAll("dialog[open]").length === 1 && document.querySelector("dialog[open]").getBoundingClientRect().bottom <= innerHeight + 0.5`,
      ),
    );
    await key("Escape", 27);
    await waitFor(`document.querySelectorAll("dialog[open]").length === 0`);
    await js(`(${opener}).click()`);
    await waitFor(`document.querySelectorAll("dialog[open]").length === 1`);
    await sleep(700);
    const movedFar = await drag(320);
    check(
      `${tag}: a long drag down closes the sheet`,
      await waitFor(`document.querySelectorAll("dialog[open]").length === 0`, 4000),
      movedFar,
    );
    await sleep(300);
  }
}

await send("Page.removeScriptToEvaluateOnNewDocument", capabilitiesFixture);
for (const [width, height] of [
  [1896, 943],
  [390, 844],
]) {
  const tag = `${width}x${height} sale confirmation`;
  await send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: width < 600,
  });
  await send("Page.navigate", { url: `${BASE}/dev/screens/sale-confirm` });
  if (
    !(await must(`${tag} opens`, '!!document.querySelector("dialog[open] .sale-confirm button:last-child")'))
  )
    continue;
  await js("document.fonts.ready.then(() => true)");
  const gap = await js(`(() => {
    const dialog = document.querySelector("dialog[open]");
    const back = dialog.querySelector(".sale-confirm .actions button:last-child");
    return Math.round(dialog.getBoundingClientRect().bottom - back.getBoundingClientRect().bottom);
  })()`);
  check(`${tag} ends just below Back`, gap >= 0 && gap <= 32, `${gap}px below Back`);
}
for (const [w, h, mobile, label] of /** @type {const} */ ([
  [1440, 900, false, "1440x900"],
  [390, 844, true, "390x844"],
])) {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile });
  await send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await send("Page.navigate", { url: BASE });
  if (
    !(await must(
      `${label}: Discovery and Connect wallet hydrate`,
      `${discovery} && ${hydrated("#tk-q")} && ${hydrated(".topbar button[aria-haspopup=dialog]")}`,
      45000,
    ))
  )
    continue;
  await js("document.fonts.ready.then(() => true)");
  // The finder shows itself after FINDER_WAIT_MS even when the trends are late; a late trend strip then pushes the
  // search down. Let it arrive first, so a move seen while the dialog is open is the dialog's.
  await waitFor(`!!document.querySelector(".tk-strip")`, 20000);
  for (const [name, opener] of Object.entries(OPENERS)) await checkDialog(`${label} ${name}`, opener, mobile);
}

// The home page offers only Rip, so its overview holds the token story and Rip (guideChoices); the token story is the
// longer of the two.
const STORY_CHOICE = 'b.querySelector(".guide-choice-title")?.textContent === "Packs for your token"';
const GUIDE_COUNTER = `document.querySelector("dialog[open] .visually-hidden[aria-live]")?.textContent?.match(/^Step \\d+ of \\d+/)?.[0] ?? null`;
/** @param {string | null} counter */
const stepsIn = (counter) => Number(counter?.split(" of ")[1] ?? 0);
for (const [w, h, mobile, label] of /** @type {const} */ ([
  [1440, 900, false, "1440x900"],
  [390, 844, true, "390x844"],
])) {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile });
  await send("Page.navigate", { url: BASE });
  if (
    !(await must(
      `${label} guide: the page hydrates`,
      `${discovery} && ${hydrated(".site-foot button")}`,
      45000,
    ))
  )
    continue;
  await js(
    `[...document.querySelectorAll(".site-foot button")].find((b) => b.textContent.includes("How it works")).click()`,
  );
  const opened = await waitFor(`document.querySelectorAll("dialog[open]").length === 1`, 5000);
  check(`${label} guide: "How it works" in the footer opens it`, opened);
  if (!opened) continue;
  await sleep(500);
  const full = JSON.parse(
    await js(
      `(() => { const r = document.querySelector("dialog[open]").getBoundingClientRect(); return JSON.stringify({ w: r.width, h: r.height, vw: innerWidth, vh: innerHeight }); })()`,
    ),
  );
  check(
    `${label} guide: a full-screen story (the page's own scrollbar may take up to 20px)`,
    full.w >= full.vw - 20 && full.h >= full.vh - 1,
    `${Math.round(full.w)}x${Math.round(full.h)} in ${full.vw}x${full.vh}`,
  );
  await js(`[...document.querySelectorAll("dialog[open] button")].find(b => ${STORY_CHOICE})?.click()`);
  if (
    !(await must(
      `${label} guide: Packs for your token opens from the overview`,
      `(${GUIDE_COUNTER})?.startsWith("Step 1 of ")`,
    ))
  )
    continue;
  const steps = stepsIn(await js(GUIDE_COUNTER));
  let allSteps = steps >= 2;
  let skipEverywhere = true;
  for (let i = 1; i <= steps; i++) {
    const st = JSON.parse(
      await js(
        `JSON.stringify({ counter: ${GUIDE_COUNTER}, skip: !!document.querySelector('dialog[open] .story-x'), top: document.querySelector("dialog[open]").getBoundingClientRect().top, bottom: document.querySelector("dialog[open]").getBoundingClientRect().bottom, vh: innerHeight, scrolls: (() => { const b = document.querySelector("dialog[open] .story-body"); return b.scrollHeight > b.clientHeight + 1; })() })`,
      ),
    );
    allSteps &&= st.counter === `Step ${i} of ${steps}` && st.bottom <= st.vh + 0.5 && st.top >= 0;
    skipEverywhere &&= st.skip;
    if (i === 2) await shot(`guide-step-2-${label}.png`);
    if (i < steps) await js(`document.querySelector("dialog[open] .story-next").click()`);
  }
  check(`${label} guide: ${steps} steps with a counter, each inside the window`, allSteps);
  check(`${label} guide: the X is on every step`, skipEverywhere);
  await js(`document.querySelector("dialog[open] .story-x").click()`);
  check(
    `${label} guide: the X closes it`,
    await waitFor(`document.querySelectorAll("dialog[open]").length === 0`),
  );
}

{
  await send("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await send("Page.navigate", { url: BASE });
  const touchReady = await must(
    "390x844 guide, real touch: the page hydrates",
    `${discovery} && ${hydrated(".site-foot button")}`,
    45000,
  );
  /** @param {string} matcher */
  const tap = async (matcher) => {
    const rectOf = () =>
      js(
        `(() => { const b = [...document.querySelectorAll("dialog[open] button")].find((b) => ${matcher}); if (!b) return null; const r = b.getBoundingClientRect(); return JSON.stringify([r.x + r.width / 2, r.y + r.height / 2]); })()`,
      );
    let at = await rectOf();
    for (let i = 0; i < 30; i++) {
      await sleep(120);
      const next = await rectOf();
      if (next && next === at) break;
      at = next;
    }
    if (!at) return false;
    const [x, y] = JSON.parse(at);
    const hit = await js(
      `(() => { const e = document.elementFromPoint(${x}, ${y}); return !!e && !!e.closest("dialog[open]"); })()`,
    );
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
  if (touchOpened) {
    check(
      "390x844 guide: tap Packs for your token in the overview",
      (await tap(STORY_CHOICE)) && (await waitFor(`(${GUIDE_COUNTER})?.startsWith("Step 1 of ")`)),
    );
    const steps = stepsIn(await counter());
    await tap(`b.textContent === "Next"`);
    check(
      "390x844 guide, real touch: a tap on Next goes to step 2",
      (await counter()) === `Step 2 of ${steps}`,
      String(await counter()),
    );
    await tap(`b.getAttribute("aria-label") === "Back"`);
    check(
      "390x844 guide, real touch: a tap on Back returns to step 1",
      (await counter()) === `Step 1 of ${steps}`,
      String(await counter()),
    );
    await tap(`b.getAttribute("aria-label") === "Close"`);
    check(
      "390x844 guide, real touch: a tap on the X closes it",
      await waitFor(`document.querySelectorAll("dialog[open]").length === 0`, 3000),
    );
  }
  await send("Emulation.setTouchEmulationEnabled", { enabled: false });
}

const targets = await readPackTargets(BASE);
const cleanScreens = [
  ["home", "/"],
  ["/cards", "/cards"],
  ["/terms", "/terms"],
  ["pack screen", targets.details],
];
if (process.env.LOAN_CARD) cleanScreens.push(["Card screen", `/cards/${process.env.LOAN_CARD}`]);
await send("Emulation.setDeviceMetricsOverride", {
  width: 1440,
  height: 900,
  deviceScaleFactor: 1,
  mobile: false,
});
// The guide above preloads its next step's picture; Chrome warns a few seconds later when it went unused, which can
// land after the next navigation. Let the last page's warnings arrive before the first clean load is judged.
await send("Page.navigate", { url: "about:blank" });
await sleep(4000);
for (const [name, path] of cleanScreens) {
  consoleErrors.length = 0;
  await send("Page.navigate", { url: `${BASE}${path}` });
  await waitFor(`document.body.innerText.length > 60`, 45000);
  await sleep(6000);
  if (name === "pack screen") {
    for (let i = 0; i < 3; i++) {
      await js(`window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" })`);
      await sleep(2500);
    }
  }
  const issues = await js(
    `(() => { const t = document.querySelector("nextjs-portal")?.shadowRoot?.textContent ?? ""; const m = t.match(/(\\d+)\\s+Issues?\\b/); return m ? Number(m[1]) : 0; })()`,
  );
  check(
    `${name}: loads with no console warning or error`,
    consoleErrors.length === 0,
    consoleErrors.slice(0, 2).join(" | "),
  );
  check(`${name}: shows no dev overlay issue`, issues === 0, `${issues} issue(s)`);
}

{
  /** @type {[number,number,boolean][]} */
  const gridSizes = [
    [1280, 720, false],
    [1536, 864, false],
    [1920, 1080, false],
    [390, 844, true],
  ];
  for (const [w, h, mobile] of gridSizes) {
    const label = `${w}x${h}`;
    await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile });
    await send("Page.navigate", { url: BASE + targets.details });
    const loaded = await waitFor(`document.querySelectorAll(".grid-card[data-address]").length >= 8`, 45000);
    check(`${label} pack grid: loads its cards`, loaded);
    if (!loaded) continue;
    await sleep(1500);
    const g = JSON.parse(
      await js(`JSON.stringify((() => {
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
    })())`),
    );
    check(
      `${label} pack grid: no tile overlaps another`,
      g.overlaps === 0,
      `${g.overlaps} overlaps in ${g.count} tiles`,
    );
    check(
      `${label} pack grid: no caption or price runs outside its tile`,
      g.spill === 0,
      `${g.spill} spills`,
    );
    check(
      `${label} pack grid: no card appears twice`,
      g.duplicates === 0 && g.taken > 0,
      `${g.duplicates} duplicates of ${g.taken}`,
    );
    const wantColumns = w >= 1280 ? 4 : 2;
    check(
      `${label} pack grid: ${wantColumns} or more columns`,
      g.columns >= wantColumns,
      `${g.columns} columns, tiles ${g.width}px wide`,
    );
  }
}

consoleErrors.length = 0;
await send("Page.navigate", { url: BASE });
await must("Discovery loads before client navigation", discovery, 45000);
await sleep(1500);
for (const href of ["/cards", "/terms", "/"]) {
  await js(`document.querySelector('a[href="${href}"]')?.click()`);
  await sleep(2500);
}
check(
  "client navigation between screens: no console warning or error",
  consoleErrors.length === 0,
  consoleErrors.slice(0, 2).join(" | "),
);

/** @type {[number,number,boolean,string][]} */
const BAR_SIZES = [
  [390, 844, true, "390x844"],
  [1280, 720, false, "1280x720"],
  [1440, 900, false, "1440x900"],
  [1500, 940, false, "1500x940"],
  [1536, 864, false, "1536x864"],
  [1920, 1080, false, "1920x1080"],
];
const screens = [["pack screen", targets.details]];
if (process.env.LOAN_CARD) screens.push(["Card on loan", `/cards/${process.env.LOAN_CARD}`]);
for (const [w, h, mobile, label] of BAR_SIZES) {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile });
  for (const [name, path] of screens) {
    await send("Page.navigate", { url: `${BASE}${path}` });
    const ready = await waitFor(
      `!!document.querySelector(".pinned-bar") && document.body.innerText.length > 80`,
    );
    check(`${label} ${name}: has its pinned bar`, ready);
    if (!ready) continue;
    await sleep(2500);
    const pad = JSON.parse(
      await js(
        `JSON.stringify({ padding: parseFloat(getComputedStyle(document.body).paddingBottom), bar: document.querySelector(".pinned-bar").getBoundingClientRect().height, fixed: getComputedStyle(document.querySelector(".pinned-bar")).position === "fixed" })`,
      ),
    );
    check(
      `${label} ${name}: the page's bottom padding is at least the bar's height`,
      !pad.fixed || pad.padding >= pad.bar,
      `${pad.padding}px for a ${pad.bar}px bar`,
    );
    if (w >= 900) {
      const fixedBands = await js(`[...document.querySelectorAll("body *")].filter(el =>
        getComputedStyle(el).position === "fixed" && el.getBoundingClientRect().width > 0 &&
        el.getBoundingClientRect().height > 0 && !el.closest("dialog, nextjs-portal")
      ).map(el => el.className || el.tagName)`);
      if (name === "pack screen") {
        check(
          `${label} ${name}: only the Rip bar stays fixed on desktop`,
          fixedBands.length === 1 && fixedBands[0] === "pinned-bar rip-bar",
          fixedBands.join(", "),
        );
      } else {
        check(
          `${label} ${name}: nothing fixed covers the page on a wide window`,
          fixedBands.length === 0,
          fixedBands.join(", "),
        );
      }
    }
    if (name === "pack screen") continue;
    await js(`window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" })`);
    await sleep(600);
    const m = JSON.parse(
      await js(
        `JSON.stringify({ scrolled: Math.round(scrollY), height: document.documentElement.scrollHeight, view: innerHeight, bar: document.querySelector(".pinned-bar").getBoundingClientRect().top, barBottom: document.querySelector(".pinned-bar").getBoundingClientRect().bottom, fixed: getComputedStyle(document.querySelector(".pinned-bar")).position === "fixed", foot: document.querySelector(".site-foot")?.getBoundingClientRect().bottom ?? null, footTop: document.querySelector(".site-foot")?.getBoundingClientRect().top ?? null })`,
      ),
    );
    const gap = Math.round(m.fixed ? m.bar - m.foot : m.footTop - m.barBottom);
    check(
      `${label} ${name}: the end of the page clears the bar`,
      gap >= 12,
      `${gap}px between the footer and the bar (scrolled ${m.scrolled} of ${m.height - m.view})`,
    );
  }
}

if (process.env.WITH_WALLET) {
  const ok = check;
  await send("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await send("Page.navigate", { url: BASE });
  ok("wallet: the first screen loads", await waitFor(discovery));
  ok(
    "wallet: the page hydrates with a Connect wallet button",
    await waitFor(
      `${hydrated(".site-header .btn.chip")} && /Connect wallet/.test(document.querySelector(".site-header")?.innerText ?? "")`,
      45000,
    ),
  );
  await js(`document.querySelector(".site-header .btn.chip").click()`);
  ok(
    "wallet: Connect wallet offers the demo wallet",
    await waitFor(`!!document.querySelector("dialog[open] .btn.secondary")`),
  );
  await js(
    `[...document.querySelectorAll("dialog[open] .btn")].find((b) => b.textContent.includes("demo wallet")).click()`,
  );
  const usdcInAccount = async () => {
    await js(`document.querySelector(".site-header .btn.chip").click()`);
    if (!(await waitFor(`!!document.querySelector('[role="menuitem"]')`, 3000))) return false;
    await js(
      `[...document.querySelectorAll('[role="menuitem"]')].find((i) => i.textContent === "Balance and funds").click()`,
    );
    if (!(await waitFor(`!!document.querySelector("dialog[open] .account-balance")`, 5000))) return false;
    const funded = await js(
      `/[$][1-9]/.test(document.querySelector("dialog[open] .account-balance .stat-value").textContent)`,
    );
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
  const pill = `document.querySelector(".site-header .btn.chip")`;
  const menuState = `JSON.stringify({ open: !!document.querySelector('[role="menu"]'), dialog: document.querySelectorAll("dialog[open]").length, items: [...document.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent), expanded: ${pill}.getAttribute("aria-expanded"), pillFocused: document.activeElement === ${pill}, navVisible: !!document.querySelector('.tabbar a[href="/cards"]')?.offsetParent })`;
  const menu = async () => JSON.parse(await js(menuState));
  let m = await menu();
  ok("wallet: on a phone the tab bar shows Your Cards", m.navVisible, JSON.stringify(m));
  await js(`${pill}.click()`);
  await sleep(300);
  m = await menu();
  ok(
    "wallet: its button opens a menu under it, not a dialog",
    m.open && m.dialog === 0 && m.expanded === "true",
    JSON.stringify(m),
  );
  ok(
    "wallet: the menu holds Your Cards, Copy address, Balance and funds and Disconnect",
    m.items.join("|") === "Your Cards|Copy address|Balance and funds|Disconnect",
    JSON.stringify(m),
  );
  await shot(`account-menu-wallet.png`);
  await key("Escape", 27);
  await waitFor(`!document.querySelector('[role="menu"]')`, 3000);
  m = await menu();
  ok(
    "wallet: Escape closes the menu and gives focus back to the button",
    !m.open && m.expanded === "false" && m.pillFocused,
    JSON.stringify(m),
  );
  await js(`${pill}.click()`);
  await sleep(200);
  await click(10, 700);
  ok(
    "wallet: a tap outside closes the menu",
    await waitFor(`!document.querySelector('[role="menu"]')`, 3000),
  );
  await js(`${pill}.click()`);
  await sleep(200);
  await js(
    `[...document.querySelectorAll('[role="menuitem"]')].find((i) => i.textContent === "Balance and funds").click()`,
  );
  const funds = await waitFor(`!!document.querySelector("dialog[open] .account")`, 8000);
  ok(
    "wallet: Balance and funds opens the account dialog and closes the menu",
    funds && (await waitFor(`!document.querySelector('[role="menu"]')`, 3000)),
  );
  if (funds) {
    await key("Escape", 27);
    ok(
      "wallet: Escape closes the account dialog",
      await waitFor(`document.querySelectorAll("dialog[open]").length === 0`, 5000),
    );
  }
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await sleep(400);
  ok("wallet: on a wide screen the navbar shows Your Cards", (await menu()).navVisible);
  await send("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await sleep(300);
  if (targets.purchase) await send("Page.navigate", { url: BASE + targets.purchase });
  const rip = 'document.querySelector(".mint-store button.rip:enabled")';
  const ready =
    Boolean(targets.purchase) &&
    (await waitFor(
      `${hydrated(".mint-store button.rip")} && document.querySelector(".account-menu") && ${rip}?.textContent.trim() === "Rip · $25"`,
      45000,
    ));
  ok("wallet: the token shelf offers a $25 Rip", ready);
  if (ready) await js(`${rip}.click()`);
  const landed =
    ready &&
    (await waitFor(
      `location.pathname.startsWith("/cards/") && !!document.querySelector(".pinned-bar")`,
      120000,
    ));
  ok("wallet: a rip lands on the owned Card screen", landed);
  if (landed) {
    for (const [w, h, mobile, label] of BAR_SIZES) {
      await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile });
      await sleep(1500);
      const pad = JSON.parse(
        await js(
          `JSON.stringify({ padding: parseFloat(getComputedStyle(document.body).paddingBottom), bar: document.querySelector(".pinned-bar").getBoundingClientRect().height, fixed: getComputedStyle(document.querySelector(".pinned-bar")).position === "fixed" })`,
        ),
      );
      ok(
        `${label} owned Card: the page's bottom padding is at least the bar's height`,
        !pad.fixed || pad.padding >= pad.bar,
        `${pad.padding}px for a ${pad.bar}px bar`,
      );
      for (let last = -1, i = 0; i < 20; i++) {
        await js(`window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" })`);
        await sleep(600);
        const h = await js(`document.documentElement.scrollHeight`);
        if (h === last) break;
        last = h;
      }
      const gap = await js(
        `(() => { const b = document.querySelector(".pinned-bar"); const f = document.querySelector(".site-foot").getBoundingClientRect(); const r = b.getBoundingClientRect(); return getComputedStyle(b).position === "fixed" ? Math.round(r.top - f.bottom) : Math.round(f.top - r.bottom); })()`,
      );
      ok(`${label} owned Card: the end of the page clears the bar`, gap >= 12, `${gap}px`);
      await js(`window.scrollTo({ top: 0, behavior: "instant" })`);
      await js(
        `[...document.querySelectorAll("button")].find((b) => b.textContent.includes(${JSON.stringify(BORROW_BUTTON)})).click()`,
      );
      const open = await waitFor(`!!document.querySelector(".ticket .ticket-bar")`);
      ok(`${label} trade ticket: opens`, open);
      if (open) {
        const live = await waitFor(
          `[...document.querySelectorAll(".ticket .market-chip")].every((c) => /\\$/.test(c.innerText)) && ![...document.querySelectorAll(".ticket .stat-tile")].some((t) => /…/.test(t.innerText))`,
          25000,
        );
        await sleep(800);
        const t = JSON.parse(
          await js(`JSON.stringify({
          perps: !![...document.querySelectorAll(".ticket .seg-c")].find((b) => b.textContent === "Perps" && b.getAttribute("aria-pressed") === "true"),
          predictions: !![...document.querySelectorAll(".ticket .seg-c")].find((b) => b.textContent === "Predictions"),
          markets: document.querySelectorAll(".ticket .market-chip").length,
          leverage: [...document.querySelectorAll('.ticket fieldset[aria-label="Leverage"] .seg-c[aria-pressed="true"]')].map((b) => b.textContent).join(),
          labels: [...document.querySelectorAll(".ticket .stat-label")].map((l) => l.firstChild?.textContent ?? ""),
          chart: !!document.querySelector(".ticket .ticket-chart svg"),
          actions: [...document.querySelectorAll(".ticket .ticket-actions button")].map((b) => b.textContent),
          barBottom: Math.round(document.querySelector(".ticket-bar").getBoundingClientRect().bottom),
          vh: innerHeight,
          caps: !!document.querySelector(".ticket .stat-label .info-btn")
        })`),
        );
        ok(`${label} trade ticket: Perps chosen by default without Predictions`, t.perps && !t.predictions);
        ok(
          `${label} trade ticket: three markets with live prices, a chart and the order's numbers`,
          live &&
            t.markets === 3 &&
            t.chart &&
            ["Size", "Entry price", "Liquidation price", "Fee", "Repay by"].every((l) =>
              t.labels.includes(l),
            ),
          t.labels.join(", "),
        );
        ok(`${label} trade ticket: opens on 3x`, t.leverage === "3x", t.leverage);
        ok(
          `${label} trade ticket: Long and Short are the two actions, pinned inside the window on a phone and ending the panel on a wide window`,
          t.actions.join() === "Long,Short" &&
            (t.barBottom <= t.vh ||
              (await js(`getComputedStyle(document.querySelector(".ticket-bar")).position`)) === "static"),
          `bar bottom ${t.barBottom} of ${t.vh}`,
        );
        await js(`window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" })`);
        await sleep(500);
        const clear = await js(
          `(() => { const b = document.querySelector(".ticket-bar"); const f = document.querySelector(".site-foot").getBoundingClientRect(); const r = b.getBoundingClientRect(); return getComputedStyle(b).position === "fixed" ? Math.round(r.top - f.bottom) : Math.round(f.top - r.bottom); })()`,
        );
        ok(`${label} trade ticket: the end of the page clears the bar`, clear >= 12, `${clear}px`);
        await js(`window.scrollTo({ top: 0, behavior: "instant" })`);
        await js(`document.querySelector(".ticket .back-arrow").click()`);
        ok(
          `${label} trade ticket: Back returns to the Card`,
          await waitFor(
            `!document.querySelector(".ticket") && !!document.querySelector(".card-title")`,
            8000,
          ),
        );
      }
    }
  }
}

chromium.stop();
console.log(results.failed ? `${results.failed} check(s) FAILED` : "all dialog checks passed");
process.exit(results.failed ? 1 : 0);
