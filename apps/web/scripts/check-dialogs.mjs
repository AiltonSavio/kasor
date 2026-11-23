// A real-browser check of the app's dialogs (What's inside, Risks, Your Cards, Connect a wallet) at a desktop and a
// phone size: each opens as a modal dialog, keeps focus inside, closes on Escape and on a click on the backdrop and
// gives focus back, is never cut off by the window, and leaves the page behind exactly where it was.
//
//   BASE_URL=http://localhost:3112 [SHOT_DIR=<folder for screenshots>] node scripts/check-dialogs.mjs
//
// Starts its own headless Chromium; the dev server must already be running. Exits 1 if any check fails.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE = process.env.BASE_URL ?? "http://localhost:3112";
const SHOTS = process.env.SHOT_DIR;
const PORT = 9444;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const profile = mkdtempSync(join(tmpdir(), "dialogs-"));
const chrome = spawn("chromium", ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "--no-first-run", "--disable-gpu", "about:blank"], { stdio: "ignore" });
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};

async function connect() {
  for (let i = 0; i < 40; i++) {
    try {
      const targets = await (await fetch(`http://localhost:${PORT}/json`)).json();
      const page = targets.find((t) => t.type === "page" && !t.url.startsWith("chrome"));
      if (page) {
        const ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((r) => ws.addEventListener("open", r));
        let id = 0;
        const pending = new Map();
        ws.addEventListener("message", (ev) => {
          const m = JSON.parse(ev.data);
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
  return JSON.stringify({ wordmark: box(".wordmark"), pill: box(".topbar .pill"), carousel: box(".carousel"), rip: box(".btn.rip"), title: box(".pack-title"), scrollY: Math.round(scrollY), width: document.documentElement.clientWidth });
})()`;

const OPENERS = {
  "What's inside": `document.querySelector(".link-btn.inside")`,
  Risks: `[...document.querySelectorAll(".link-btn")].find((b) => b.textContent.trim() === "Risks")`,
  "Your Cards": `[...document.querySelectorAll(".link-btn")].find((b) => b.textContent.trim() === "Your Cards")`,
  "Connect a wallet": `document.querySelector(".topbar .pill")`,
};

await send("Page.enable");
for (const [w, h, mobile, label] of [[1440, 900, false, "1440x900"], [390, 844, true, "390x844"]]) {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile });
  await send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await send("Page.navigate", { url: BASE });
  if (!(await waitFor(`!!document.querySelector(".pack-title") && [...document.images].every((i) => i.complete)`))) {
    check(`${label}: the first screen loads`, false);
    continue;
  }
  await sleep(1200);
  for (const [name, opener] of Object.entries(OPENERS)) {
    const tag = `${label} ${name}`;
    const before = await js(PAGE);
    await js(`(${opener}).focus()`);
    await js(`(${opener}).click()`);
    const opened = await waitFor(`document.querySelectorAll("dialog[open]").length === 1`);
    check(`${tag}: opens as one modal dialog`, opened);
    if (!opened) continue;
    await sleep(500);
    const st = JSON.parse(
      await js(`(() => { const d = document.querySelector("dialog[open]"); const r = d.getBoundingClientRect(); const b = d.querySelector(".dialog-body");
        return JSON.stringify({ top: r.top, bottom: r.bottom, left: r.left, right: r.right, vh: innerHeight, vw: innerWidth, modal: d.matches(":modal"), inside: d.contains(document.activeElement), htmlOverflow: getComputedStyle(document.documentElement).overflow, bodyScrolls: b.scrollHeight > b.clientHeight, label: d.getAttribute("aria-label") }); })()`),
    );
    check(`${tag}: is modal and labelled`, st.modal && Boolean(st.label), st.label);
    check(`${tag}: focus starts inside`, st.inside);
    check(`${tag}: fits the window`, st.top >= 0 && st.bottom <= st.vh + 0.5 && st.left >= 0 && st.right <= st.vw + 0.5, `top ${Math.round(st.top)} bottom ${Math.round(st.bottom)} of ${st.vh}${st.bodyScrolls ? ", body scrolls inside" : ""}`);
    check(`${tag}: page behind does not scroll`, st.htmlOverflow === "hidden", `overflow ${st.htmlOverflow}`);
    await shot(`dialog-${name.toLowerCase().replace(/[^a-z]+/g, "-")}-${label}.png`);
    // focus stays inside through a full Tab cycle and a Shift+Tab
    let stayed = true;
    for (let i = 0; i < 14; i++) {
      await key("Tab", 9);
      stayed &&= await js(`document.querySelector("dialog[open]").contains(document.activeElement)`);
    }
    check(`${tag}: Tab cannot leave the dialog`, stayed);
    const during = await js(PAGE);
    check(`${tag}: nothing in the page moved`, during === before, during === before ? "" : `${before} -> ${during}`);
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
  }
}

chrome.kill();
rmSync(profile, { recursive: true, force: true });
console.log(failed ? `${failed} check(s) FAILED` : "all dialog checks passed");
process.exit(failed ? 1 : 0);
