// A small Chrome DevTools Protocol client for the scripts that drive a real browser: a headless Chromium started on this
// machine, or Chrome on a phone reached over `adb forward tcp:<port> localabstract:chrome_devtools_remote`.
import { writeFileSync } from "node:fs";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Opens a new tab at `url` on the browser at `cdpUrl` (for example http://localhost:9222) and attaches to it. Returns the
 * helpers below; `close()` closes the tab and the connection.
 */
export async function openTab(cdpUrl, url) {
  const res = await fetch(`${cdpUrl}/json/new?${encodeURIComponent(url)}`, { method: "PUT" });
  if (res.ok) return attach(cdpUrl, await res.json());
  // Chrome on Android does not open tabs over HTTP: ask the browser itself, then find the tab it made.
  const version = await (await fetch(`${cdpUrl}/json/version`)).json();
  const browser = new WebSocket(version.webSocketDebuggerUrl.replace(/^ws:\/\/[^/]+/, `ws://${new URL(cdpUrl).host}`));
  await new Promise((resolve, reject) => {
    browser.addEventListener("open", resolve);
    browser.addEventListener("error", () => reject(new Error(`could not reach the browser at ${cdpUrl}`)));
  });
  const targetId = await new Promise((resolve, reject) => {
    browser.addEventListener("message", (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id !== 1) return;
      m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result.targetId);
    });
    browser.send(JSON.stringify({ id: 1, method: "Target.createTarget", params: { url } }));
  });
  browser.close();
  for (let i = 0; i < 20; i++) {
    const target = (await (await fetch(`${cdpUrl}/json`)).json()).find((t) => t.id === targetId);
    if (target) return attach(cdpUrl, target);
    await sleep(200);
  }
  throw new Error(`the browser at ${cdpUrl} opened a tab that cannot be found`);
}

/** Attaches to the tab already open whose address starts with `prefix` (the newest one), without reloading it. */
export async function attachTab(cdpUrl, prefix) {
  const targets = await (await fetch(`${cdpUrl}/json`)).json();
  const target = targets.find((t) => t.type === "page" && t.url.startsWith(prefix));
  if (!target) throw new Error(`no tab at ${prefix} (open: ${targets.map((t) => t.url).join(", ")})`);
  return attach(cdpUrl, target);
}

async function attach(cdpUrl, target) {
  // a phone's Chrome reports the socket with the device-side host; the forward is on this machine
  const wsUrl = target.webSocketDebuggerUrl.replace(/^ws:\/\/[^/]+/, `ws://${new URL(cdpUrl).host}`);
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve);
    ws.addEventListener("error", () => reject(new Error(`could not attach to ${wsUrl}`)));
  });
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
    } else if (m.method) {
      for (const l of listeners) l(m);
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const i = ++id;
      pending.set(i, { resolve, reject });
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  await send("Page.enable");
  await send("Runtime.enable");

  /** Evaluates an expression in the page and returns its value (a promise is awaited). */
  const js = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    }
    return r.result.value;
  };
  /** Waits until the expression is truthy; false when it never was within `ms`. */
  const waitFor = async (expression, ms = 30_000, every = 200) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      try {
        if (await js(expression)) return true;
      } catch {
        // the page is between two documents
      }
      await sleep(every);
    }
    return false;
  };
  /** The centre of the first element the expression returns, in CSS pixels of the visual viewport, after scrolling it into view. */
  const centreOf = async (elementExpression) => {
    const box = await js(`(() => {
      const el = ${elementExpression};
      if (!el) return null;
      el.scrollIntoView({ block: "center", behavior: "instant" });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
    })()`);
    if (!box) throw new Error(`nothing to tap: ${elementExpression}`);
    return box;
  };
  /** A finger tap at a point: touch down and up, as the page receives them from a real screen. */
  const tapAt = async (x, y) => {
    await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  /** Taps the centre of an element. */
  const tap = async (elementExpression) => {
    const { x, y } = await centreOf(elementExpression);
    await sleep(120);
    await tapAt(x, y);
    return { x, y };
  };
  /** Two taps on the same element with nothing between them: a double tap. */
  const doubleTap = async (elementExpression, gapMs = 60) => {
    const { x, y } = await centreOf(elementExpression);
    await sleep(120);
    await tapAt(x, y);
    await sleep(gapMs);
    await tapAt(x, y);
    return { x, y };
  };
  /** The first button (or link) whose text contains `text`, as an expression for `tap`. */
  const button = (text) =>
    `[...document.querySelectorAll("button, a.btn, a.btn-quiet, a.receipt-link")].find((b) => b.offsetParent !== null && !b.disabled && b.textContent.replace(/\\s+/g, " ").includes(${JSON.stringify(text)}))`;
  const shot = async (file) => {
    const { data } = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(file, Buffer.from(data, "base64"));
    return file;
  };
  /** What is on the screen in words, for the evidence beside a screenshot. */
  const read = () =>
    js(`JSON.stringify({ url: location.href, w: innerWidth, h: innerHeight, text: document.body.innerText, buttons: [...document.querySelectorAll("button, a.btn")].filter((b) => b.offsetParent !== null).map((b) => b.textContent.replace(/\\s+/g, " ").trim() + (b.disabled ? "|disabled" : "")) })`).then(
      JSON.parse,
    );
  const close = async () => {
    try {
      await fetch(`${cdpUrl}/json/close/${target.id}`);
    } catch {
      // the browser is gone
    }
    ws.close();
  };
  /** Lets go of the tab and leaves it open. */
  const detach = () => ws.close();
  return {
    send,
    js,
    waitFor,
    tap,
    tapAt,
    doubleTap,
    button,
    shot,
    read,
    close,
    detach,
    on: (l) => listeners.push(l),
  };
}
