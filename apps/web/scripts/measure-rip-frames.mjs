// Frame times of the 3D rip on a real device, without buying a pack: the dev rip screen with fixed data, torn by a real touch
// swipe along the seal. Reports, per run, the longest frame and the 95th percentile in each part of the screen: the start (the
// overlay up to the 3D pack on screen), the wait (the pack on screen until the finger lands) and the tear (the finger down
// until the overlay is gone), and the burst (2.0 s to 3.4 s after the tear by the scene's own clock). Ticket 57 compares these
// before and after its change; ticket 64 compares the burst.
//
//   adb forward tcp:9444 localabstract:chrome_devtools_remote     (a phone's browser; release the forward when done)
//   CDP_URL=http://localhost:9444 BASE_URL=http://localhost:3147 [QUERY="pack=25&delay=6000"] [RUNS=3] [WAIT_MS=3000] \
//     [OUT=<file.json>] node scripts/measure-rip-frames.mjs
//
// Without CDP_URL it starts its own headless Chromium (CHROMIUM=<command> picks the binary, e.g. a wrapper that keeps the GPU). VIEWPORT=<w>x<h> sizes the window and turns on touch (a desktop
// window: VIEWPORT=1440x900; ticket 64 measures the wide stage that way).
import { writeFileSync } from "node:fs";
import { openTab, sleep, startChromium } from "./cdp.mjs";

const CDP = process.env.CDP_URL ?? (await startChromium({ name: "rip-frames", command: process.env.CHROMIUM })).cdpUrl;
const VIEWPORT = process.env.VIEWPORT?.split("x").map(Number);
const BASE = process.env.BASE_URL ?? "http://localhost:3111";
const QUERY = process.env.QUERY ?? "pack=25&delay=6000";
const RUNS = Number(process.env.RUNS ?? 3);
const WAIT_MS = Number(process.env.WAIT_MS ?? 3000);

const RECORDER = `(() => {
  const p = (window.__frames = { frames: [], marks: {} });
  let last = performance.now();
  const frame = (now) => {
    const overlay = document.querySelector(".rip3d");
    // the same signal on every build: the dev screen publishes the scene once it draws
    const sceneUp = !!overlay && !!window.__rip3d?.scene;
    if (overlay && p.marks.overlay === undefined) p.marks.overlay = now;
    if (sceneUp && p.marks.scene === undefined) p.marks.scene = now;
    if (!overlay && p.marks.overlay !== undefined && p.marks.gone === undefined) p.marks.gone = now;
    p.frames.push({ at: now, ms: now - last, played: window.__rip3d?.scene?.elapsedAfterTear ?? 0 });
    last = now;
    if (p.marks.gone === undefined) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
})()`;

const summary = (frames) => {
  const ms = frames.map((f) => f.ms).sort((a, b) => a - b);
  const q = (p) => (ms.length ? Math.round(ms[Math.min(ms.length - 1, Math.floor(p * ms.length))] * 10) / 10 : null);
  return { frames: ms.length, p95: q(0.95), max: q(1), over50: ms.filter((m) => m > 50).length };
};

const runs = [];
for (let run = 1; run <= RUNS; run++) {
  const url = `${BASE}/dev/rip3d?bar=0&${QUERY}&run=${run}-${Date.now()}`;
  const tab = await openTab(CDP, url);
  const { js, waitFor, send } = tab;
  // a tab in the background draws no frames
  await send("Page.bringToFront");
  if (VIEWPORT) {
    const [width, height] = VIEWPORT;
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
    await send("Page.reload");
  }
  if (!(await waitFor(`!!document.querySelector(".rip3d-dev-rest .btn")`, 60_000, 100))) throw new Error("no Rip button");
  // let the page settle (the 3D code and the pack face load ahead of the tap, as on the pack screen)
  await sleep(3000);
  // a dev server that has just started may reload the page once: wait for the button again right before pressing it
  if (!(await waitFor(`!!document.querySelector(".rip3d-dev-rest .btn")`, 60_000, 100))) throw new Error("no Rip button");
  await js(RECORDER);
  await js(`document.querySelector(".rip3d-dev-rest .btn").click()`);
  if (!(await waitFor(`window.__frames.marks.scene !== undefined`, 30_000, 50))) {
    await tab.close();
    throw new Error("the 3D pack never showed");
  }
  // the pack can be torn once its prompt shows (after a simulated payment, when the query has paid=)
  const prompt = `(() => { const h = document.querySelector(".rip3d-hint"); return !!h && getComputedStyle(h).opacity === "1"; })()`;
  if (!(await waitFor(prompt, 30_000, 50))) throw new Error("the tear prompt never showed");
  await sleep(WAIT_MS);
  const line = await js(`({ ...window.__rip3d.scene.tearLineOnScreen(), w: innerWidth, h: innerHeight })`);
  const y = line.y * line.h + 12;
  const x0 = line.left * line.w + 8;
  const x1 = line.right * line.w - 8;
  await js(`window.__frames.marks.finger = performance.now()`);
  const touch = (type, x) =>
    send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
  await touch("touchStart", x0);
  for (let i = 1; i <= 16; i++) {
    await touch("touchMove", x0 + ((x1 - x0) * i) / 16);
    await sleep(16);
  }
  await touch("touchEnd");
  if (!(await waitFor(`window.__frames.marks.gone !== undefined`, 40_000, 100))) throw new Error("the rip never ended");
  const { frames, marks } = await js(`window.__frames`);
  const part = (from, to) => frames.filter((f) => f.at > from && f.at <= to);
  runs.push({
    run,
    msToScene: Math.round(marks.scene - marks.overlay),
    msFingerToGone: Math.round(marks.gone - marks.finger),
    start: summary(part(marks.overlay, marks.scene)),
    wait: summary(part(marks.scene, marks.finger)),
    tear: summary(part(marks.finger, marks.gone)),
    // the burst and the reveal that starts with it: from just before the pack bursts until its glow has fallen back
    burst: summary(frames.filter((f) => f.played >= 2000 && f.played <= 3400)),
  });
  console.log(JSON.stringify(runs.at(-1)));
  await tab.close();
}
const ua = "measured with the dev rip screen";
const report = { base: BASE, query: QUERY, waitMs: WAIT_MS, note: ua, runs };
if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(report, null, 2));
