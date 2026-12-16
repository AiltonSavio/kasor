// @ts-check
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** @param {number} ms */
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * The demo wallet's stored value for a throwaway key file: the 32-byte seed, as `kasor:demo-wallet` holds it. A Solana
 * keypair file (seed then public key, 64 bytes) and a bare seed both work.
 * @param {string} file
 */
export function demoWalletSeed(file) {
  const bytes = JSON.parse(readFileSync(file, "utf8"));
  assert(Array.isArray(bytes) && bytes.length >= 32, `${file} holds no key`);
  return JSON.stringify(bytes.slice(0, 32));
}

/**
 * Mark every story as seen before checking Pack Split or buying a pack. Run with `js` or
 * `Page.addScriptToEvaluateOnNewDocument`.
 */
export const STORIES_SEEN = `for (const k of ["kasor:guide-seen", "kasor:guide-seen:split", "kasor:guide-seen:rip", "kasor:guide-seen:rip-again", "kasor:guide-seen:token"]) localStorage.setItem(k, "1");`;

/**
 * Words that find a Card's USDC sale in a button's text: the gold row "Sell for $31", or the line under Sell for the
 * token, "or sell for $31 USDC".
 */
export const USDC_SALE_WORDS = "ell for $";
/** An expression for the gold Sell for the token, enabled: its label names an amount of the token, never dollars. */
export const TOKEN_SALE = `[...document.querySelectorAll(".owned-sale .sale-row.primary")].find((b) => !b.disabled && /^Sell for [\\d,.]+/.test(b.querySelector(".btn-label")?.textContent ?? ""))`;

/**
 * The words that find a Card's Borrow button in its `textContent` (title and line run together, "BorrowUp to $45.90 to
 * trade or rip again"). One place, so a change to the button's words is one change here.
 */
export const BORROW_BUTTON = "BorrowUp to";

/**
 * A headless browser reports no pointer at all, so `(hover: hover) and (pointer: fine)` never matches and no hover style can
 * be checked. This switch for `startChromium`'s `args` gives it a mouse: a fine pointer that hovers.
 */
export const WITH_MOUSE =
  "--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4";

/**
 * Starts a headless Chromium with a throwaway profile in the temp folder (`<name>-…`) and resolves once its DevTools answer.
 *
 * The port is one the browser picks itself (`port` 0, the default), read from the `DevToolsActivePort` file it writes into
 * its profile, and the browser answering there must name the path in that file: a check never attaches to a browser another
 * script started. With a `port` that is taken, the browser offers no DevTools and this rejects.
 *
 * When the script ends, by itself or by a signal such as `timeout`'s, the browser is killed and the profile removed;
 * `stop()` does the same earlier. The temp folder can be memory-backed, so a profile left behind costs memory until a
 * reboot. A browser that is only asked to quit saves its profile on the way out, and its helper processes outlive it for a
 * moment and write theirs back, so the whole process group is killed and the profile is deleted until it stays deleted.
 *
 * `args` are more switches for the browser; `WITH_MOUSE` is the one that gives it a mouse.
 *
 * @param {{ name: string, port?: number, command?: string, waitMs?: number, args?: string[] }} options
 * Resolves with `cdpUrl` (for `openTab` and `attachTab`), `profile`, `pid` and `stop`.
 */
export async function startChromium({ name, port = 0, command = "chromium", waitMs = 20_000, args = [] }) {
  const profile = mkdtempSync(join(tmpdir(), `${name}-`));
  const browser = spawn(
    command,
    [
      "--headless=new",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--disable-gpu",
      ...args,
      "about:blank",
    ],
    { stdio: "ignore", detached: true },
  );
  browser.unref();
  const pause = new Int32Array(new SharedArrayBuffer(4));
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    try {
      if (browser.pid === undefined) browser.kill("SIGKILL");
      else process.kill(-browser.pid, "SIGKILL");
    } catch {
      browser.kill("SIGKILL");
    }
    for (let gone = 0, tries = 0; gone < 2 && tries < 40; tries++) {
      try {
        rmSync(profile, { recursive: true, force: true });
      } catch {}
      Atomics.wait(pause, 0, 0, 25);
      gone = existsSync(profile) ? 0 : gone + 1;
    }
  };
  process.on("exit", stop);
  for (const [signal, code] of /** @type {const} */ ([
    ["SIGHUP", 129],
    ["SIGINT", 130],
    ["SIGTERM", 143],
  ])) {
    process.on(signal, () => {
      stop();
      process.exit(code);
    });
  }

  /** @param {string} why
   * @returns {never} */
  function refuse(why) {
    stop();
    throw new Error(`${command} ${why}`);
  }
  let own;
  for (const end = Date.now() + waitMs; !own && Date.now() < end; ) {
    try {
      const [activePort, path] = readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n");
      if (Number(activePort) > 0 && path) own = { port: Number(activePort), path };
    } catch {}
    if (!own) await sleep(50);
  }
  if (!own)
    return refuse(`did not open DevTools within ${waitMs} ms${port ? ` (is port ${port} taken?)` : ""}`);
  const cdpUrl = `http://127.0.0.1:${own.port}`;
  let answer;
  for (const end = Date.now() + waitMs; !answer && Date.now() < end; ) {
    try {
      answer = await (await fetch(`${cdpUrl}/json/version`)).json();
    } catch {
      await sleep(50);
    }
  }
  if (!answer) refuse(`did not answer on ${cdpUrl} within ${waitMs} ms`);
  if (!String(answer.webSocketDebuggerUrl).endsWith(own.path)) {
    refuse(
      `is not what answers on ${cdpUrl}: another browser does (${answer.webSocketDebuggerUrl}, expected ${own.path})`,
    );
  }
  return { cdpUrl, profile, pid: browser.pid, stop };
}

/**
 * Opens a new tab at `url` on the browser at `cdpUrl` (for example http://localhost:9222) and attaches to it. Returns the
 * helpers below; `close()` closes the tab and the connection.
 * @param {string} cdpUrl
 * @param {string} url
 */
export async function openTab(cdpUrl, url) {
  const res = await fetch(`${cdpUrl}/json/new?${encodeURIComponent(url)}`, { method: "PUT" });
  if (res.ok) return attach(cdpUrl, await res.json());
  // Chrome on Android does not open tabs over HTTP: ask the browser itself, then find the tab it made.
  const version = await (await fetch(`${cdpUrl}/json/version`)).json();
  const browser = new WebSocket(
    version.webSocketDebuggerUrl.replace(/^ws:\/\/[^/]+/, `ws://${new URL(cdpUrl).host}`),
  );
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
    const target = (await listTargets(cdpUrl)).find((t) => t.id === targetId);
    if (target) return attach(cdpUrl, target);
    await sleep(200);
  }
  throw new Error(`the browser at ${cdpUrl} opened a tab that cannot be found`);
}

/** @typedef {{id: string, url: string, type: string, webSocketDebuggerUrl: string}} Target */
/** @param {string} cdpUrl
 * @returns {Promise<Target[]>} */
async function listTargets(cdpUrl) {
  return (await fetch(`${cdpUrl}/json`)).json();
}

/** Attaches to the tab already open whose address starts with `prefix` (the newest one), without reloading it.
 * @param {string} cdpUrl
 * @param {string} prefix */
export async function attachTab(cdpUrl, prefix) {
  const targets = await listTargets(cdpUrl);
  const target = targets.find((t) => t.type === "page" && t.url.startsWith(prefix));
  if (!target) throw new Error(`no tab at ${prefix} (open: ${targets.map((t) => t.url).join(", ")})`);
  return attach(cdpUrl, target);
}

/** @typedef {Awaited<ReturnType<typeof attach>>} Tab */
/** @typedef {(event: {method: string, params: Record<string, any>}) => void} Listener */
/** @param {string} cdpUrl
 * @param {Target} target */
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
  /** @type {Listener[]} */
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
  /** @param {string} method */
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const i = ++id;
      pending.set(i, { resolve, reject });
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  await send("Page.enable");
  await send("Runtime.enable");

  /** Evaluates an expression in the page and returns its value (a promise is awaited).
   * @param {string} expression */
  const js = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    }
    return r.result.value;
  };
  /** Waits until the expression is truthy; false when it never was within `ms`.
   * @param {string} expression */
  const waitFor = async (expression, ms = 30_000, every = 200) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      try {
        if (await js(expression)) return true;
      } catch {}
      await sleep(every);
    }
    return false;
  };
  /** The centre of the first element the expression returns, in CSS pixels of the visual viewport, after scrolling it into view.
   * @param {string} elementExpression */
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
  /** A finger tap at a point: touch down and up, as the page receives them from a real screen.
   * @param {number} x
   * @param {number} y */
  const tapAt = async (x, y) => {
    await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  /** Taps the centre of an element.
   * @param {string} elementExpression */
  const tap = async (elementExpression) => {
    const { x, y } = await centreOf(elementExpression);
    await sleep(120);
    await tapAt(x, y);
    return { x, y };
  };
  /** Two taps on the same element with nothing between them: a double tap.
   * @param {string} elementExpression */
  const doubleTap = async (elementExpression, gapMs = 60) => {
    const { x, y } = await centreOf(elementExpression);
    await sleep(120);
    await tapAt(x, y);
    await sleep(gapMs);
    await tapAt(x, y);
    return { x, y };
  };
  /** The first button (or link) whose text contains `text`, as an expression for `tap`.
   * @param {string} text */
  const button = (text) =>
    `[...document.querySelectorAll("button, a.btn, a.receipt-link")].find((b) => b.offsetParent !== null && !b.disabled && b.textContent.replace(/\\s+/g, " ").includes(${JSON.stringify(text)}))`;
  /** @param {string} file */
  const shot = async (file) => {
    const { data } = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(file, Buffer.from(data, "base64"));
    return file;
  };
  /** What is on the screen in words, for the evidence beside a screenshot. */
  const read = () =>
    js(
      `JSON.stringify({ url: location.href, w: innerWidth, h: innerHeight, text: document.body.innerText, buttons: [...document.querySelectorAll("button, a.btn")].filter((b) => b.offsetParent !== null).map((b) => b.textContent.replace(/\\s+/g, " ").trim() + (b.disabled ? "|disabled" : "")) })`,
    ).then(JSON.parse);
  const close = async () => {
    try {
      await fetch(`${cdpUrl}/json/close/${target.id}`);
    } catch {}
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
    /** @param {Listener} listener */
    on: (listener) => listeners.push(listener),
  };
}

/** @param {string | undefined} value */
export function requireBaseUrl(value) {
  if (!value || !URL.canParse(value) || !["https:", "http:"].includes(new URL(value).protocol)) {
    throw new Error("BASE_URL must name an HTTP or HTTPS server");
  }
  return value;
}

/**
 * @param {Tab} tab
 * @param {string} file
 */
export async function startVideo(tab, file) {
  /** @type {{at:number, data:string}[]} */
  const shots = [];
  tab.on(({ method, params }) => {
    if (method !== "Page.screencastFrame") return;
    shots.push({ at: params.metadata.timestamp, data: params.data });
    void tab.send("Page.screencastFrameAck", { sessionId: params.sessionId });
  });
  await tab.send("Page.startScreencast", { format: "jpeg", quality: 70 });
  return async () => {
    await tab.send("Page.stopScreencast");
    writeVideo(shots, file);
  };
}

/** Writes the screencast's frames as a video that keeps each frame for the time it was on screen.
 * @param {{at: number, data: string}[]} shots
 * @param {string} file */
function writeVideo(shots, file) {
  const dir = `${file}.frames`;
  mkdirSync(dir, { recursive: true });
  const list = shots.flatMap((shot, i) => {
    const name = join(dir, `${String(i).padStart(5, "0")}.jpg`);
    writeFileSync(name, Buffer.from(shot.data, "base64"));
    const seconds = Math.max(0.01, (shots[i + 1]?.at ?? shot.at + 0.5) - shot.at);
    return [`file '${name}'`, `duration ${seconds.toFixed(3)}`];
  });
  writeFileSync(join(dir, "list.txt"), list.join("\n"));
  const even = "scale=trunc(iw/2)*2:trunc(ih/2)*2";
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      join(dir, "list.txt"),
      "-vf",
      even,
      "-fps_mode",
      "vfr",
      "-pix_fmt",
      "yuv420p",
      file,
    ],
    { stdio: "ignore" },
  );
  rmSync(dir, { recursive: true });
}

/** @param {Tab} tab */
export async function setPhoneMetrics(tab, deviceScaleFactor = 1) {
  await tab.send("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor,
    mobile: true,
  });
}

/** @param {{cdpUrl: string}} browser
 * @param {{attach?: boolean, touch?: boolean, deviceScaleFactor?: number, source?: string}} options */
export async function phoneTab(
  browser,
  { attach = false, touch = false, deviceScaleFactor = 1, source = STORIES_SEEN } = {},
) {
  const tab = await (attach ? attachTab : openTab)(browser.cdpUrl, "about:blank");
  await setPhoneMetrics(tab, deviceScaleFactor);
  if (touch)
    await tab.send("Emulation.setTouchEmulationEnabled", {
      enabled: true,
    });
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source });
  return tab;
}

/** @typedef {Pick<Tab, "button" | "js" | "waitFor">} Controls */
/** @typedef {(expression: string, ms?: number) => Promise<void>} Wait */
/** @param {Controls} tab
 * @param {string} label
 * @param {{ms?: number, wait?: Wait}} options */
export async function press(tab, label, { ms, wait } = {}) {
  const control = tab.button(label);
  if (wait) await wait(control, ms);
  else if (!(await tab.waitFor(`Boolean(${control})`, ms ?? 60000))) {
    throw new Error(`Missing ${label} at ${await tab.js("location.pathname")}`);
  }
  await tab.js(`(${control}).click()`);
}

/** @param {Controls} tab */
export async function connectDemoWallet(tab) {
  await press(tab, "Connect wallet");
  await press(tab, "Try with a demo wallet");
  assert(
    await tab.waitFor(
      "!!document.querySelector('.account-menu') && performance.getEntriesByType('resource').some(r=>new URL(r.name).pathname==='/api/drip' && r.responseStatus===200)",
      60000,
    ),
    "Starter drip did not fund the wallet",
  );
}

/** The token shelf opens the wallet chooser itself and records the drip in its fetch handler.
 * @param {Controls} tab
 * @param {Wait} wait */
export async function fundDemoWallet(tab, wait) {
  await press(tab, "Try with a demo wallet", { wait });
  await wait("window.dripped === 200", 120000);
}

/** @param {"inline" | "failure" | "plain"} format */
export function reporter(format = "inline") {
  let failed = 0;
  /** @param {unknown} ok
   * @param {string} words
   * @param {unknown} [detail] */
  function check(ok, words, detail) {
    if (!ok) failed++;
    const status = ok ? "PASS" : "FAIL";
    if (format === "plain") console.log(status, words);
    else if (format === "failure")
      console.log(`${status} ${words}${!ok && detail ? `\n     ${detail}` : ""}`);
    else console.log(`${status}  ${words}${detail ? `  (${detail})` : ""}`);
  }
  return {
    check,
    get failed() {
      return failed;
    },
    /** @param {string} words
     * @param {unknown} ok
     * @param {unknown} [detail] */
    named: (words, ok, detail) => check(ok, words, detail),
  };
}
