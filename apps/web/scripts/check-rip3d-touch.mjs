// A real touch drag on the 3D rip, in a phone-sized browser with a mobile user agent and touch input (not mouse events).
// Run with the dev server up: BASE_URL=http://localhost:3113 node scripts/check-rip3d-touch.mjs [--cdp ws://...]
// It drives Chrome over the DevTools protocol (Input.dispatchTouchEvent), so it needs a Chromium with remote debugging:
// the agent-browser session's `get cdp-url` gives one. Exits 1 when a drag does not tear.
const base = process.env.BASE_URL ?? "http://localhost:3113";
const browser = process.argv[process.argv.indexOf("--cdp") + 1] ?? process.env.CDP_URL;
if (!browser) throw new Error("pass --cdp <the browser's ws url> (agent-browser get cdp-url)");
const origin = new URL(browser);
const list = await (await fetch(`http://${origin.host}/json/list`)).json();
const page = list.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let id = 0;
const waiting = new Map();
ws.addEventListener("message", (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && waiting.has(msg.id)) waiting.get(msg.id)(msg);
});
const send = (method, params = {}) =>
  new Promise((resolve) => {
    const n = ++id;
    waiting.set(n, resolve);
    ws.send(JSON.stringify({ id: n, method, params }));
  });
const evalJs = async (expression) =>
  (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

await send("Emulation.setUserAgentOverride", { userAgent: UA });
await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });

const touch = (type, x, y) =>
  send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });

async function drag(label, from, to, steps = 18, stepMs = 16, expectTear = true) {
  await send("Page.navigate", { url: `${base}/dev/rip3d?bar=0&auto=1&pack=50` });
  await evalJs("new Promise(r => { const t = setInterval(() => { if (window.__rip3d?.scene) { clearInterval(t); r(1); } }, 50); })");
  await sleep(500);
  const line = await evalJs("JSON.stringify(window.__rip3d.scene.tearLineOnScreen())");
  const l = JSON.parse(line);
  const y = from.y ?? l.y * 844;
  const x0 = from.x ?? l.left * 390 + 10;
  const x1 = to.x ?? l.right * 390 - 10;
  const y1 = to.y ?? y;
  await touch("touchStart", x0, y);
  for (let i = 1; i <= steps; i++) {
    await touch("touchMove", x0 + ((x1 - x0) * i) / steps, y + ((y1 - y) * i) / steps);
    await sleep(stepMs);
  }
  await touch("touchEnd");
  await sleep(1200);
  const phase = await evalJs("document.querySelector('.rip3d')?.dataset.phase ?? 'none'");
  await sleep(7500);
  const end = await evalJs("({ phase: document.querySelector('.rip3d')?.dataset.phase ?? 'gone', scrollY: window.scrollY, gone: !document.querySelector('.rip3d') })");
  const torn = phase !== "idle" && phase !== "none";
  return { label, expectTear, phaseAfterDrag: phase, ...end, torn, ok: expectTear ? torn && end.gone : !torn && end.scrollY === 0 };
}

/** The seal splits under the finger: at three finger positions the visible tear front is where the finger is. */
async function tracking() {
  await send("Page.navigate", { url: `${base}/dev/rip3d?bar=0&auto=1&pack=50` });
  await evalJs("new Promise(r => { const t = setInterval(() => { if (window.__rip3d?.scene) { clearInterval(t); r(1); } }, 50); })");
  await sleep(600);
  const l = JSON.parse(await evalJs("JSON.stringify(window.__rip3d.scene.tearLineOnScreen())"));
  const left = l.left * 390;
  const width = (l.right - l.left) * 390;
  const y = l.y * 844 + 40;
  await touch("touchStart", left + 4, y);
  const seen = [];
  let x = left + 4;
  for (const f of [0.3, 0.6, 0.9]) {
    const to = left + width * f;
    const steps = 10;
    for (let i = 1; i <= steps; i++) {
      await touch("touchMove", x + ((to - x) * i) / steps, y);
      await sleep(16);
    }
    x = to;
    await sleep(350);
    seen.push({ finger: f, front: await evalJs("window.__rip3d.scene.tearFront") });
  }
  await touch("touchEnd");
  const ok = seen.every((p) => Math.abs(p.front - p.finger) < 0.12) && seen[0].front < seen[1].front && seen[1].front < seen[2].front;
  return { label: "the tear's front follows the finger at 30%, 60% and 90% of the seal", seen, ok };
}

const results = [
  await tracking(),
  await drag("along the seal", {}, {}),
  await drag("across the middle of the pack", { y: 844 * 0.62 }, {}),
  await drag("slanted, from the seal downward", {}, { y: 844 * 0.62 }),
  await drag("a short swipe from the right corner", { x: 340 }, { x: 150 }),
  await drag("a tap", { x: 195, y: 400 }, { x: 195, y: 400 }, 1),
  await drag("a drag straight down (a scroll or pull to refresh): no tear, no scroll", { x: 195, y: 300 }, { x: 195, y: 700 }, 18, 16, false),
];
console.log(JSON.stringify(results, null, 1));
ws.close();
const bad = results.filter((r) => !r.ok);
if (bad.length) {
  console.error(`FAIL: ${bad.map((b) => b.label).join("; ")}`);
  process.exit(1);
}
console.log("PASS: every sideways swipe and tap tore the pack and the sequence ran to the Reveal; a vertical drag tore nothing and the page did not scroll");
