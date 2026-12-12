//   adb forward tcp:9444 localabstract:chrome_devtools_remote     (a phone's browser; release the forward when done)
//   CDP_URL=http://localhost:9444 BASE_URL=http://localhost:3147 [QUERY="pack=25&delay=6000"] [RUNS=3] [WAIT_MS=3000] \
//     [OUT=<file.json>] node scripts/measure-rip-frames.mjs
// Each run also reports `facts`: per fact before the reveal, the milliseconds it was on screen and the milliseconds at 95% strength or more.
// RECORD=<file.mp4> also saves the last run, from the tear to the end, as a video (needs ffmpeg).
// Without CDP_URL it starts its own headless Chromium (CHROMIUM=<command> picks the binary, e.g. a wrapper that keeps the GPU). VIEWPORT=<w>x<h> sizes the window and turns on touch (a desktop
// window: VIEWPORT=1440x900; ticket 64 measures the wide stage that way).
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FLIP } from "../src/lib/rip3d/flip.ts";
import { HOLD_AT_MS } from "../src/lib/rip3d/timeline.ts";
import { openTab, sleep, startChromium } from "./cdp.mjs";

const CDP = process.env.CDP_URL ?? (await startChromium({ name: "rip-frames", command: process.env.CHROMIUM })).cdpUrl;
const VIEWPORT = process.env.VIEWPORT?.split("x").map(Number);
const BASE = process.env.BASE_URL ?? "http://localhost:3111";
const QUERY = process.env.QUERY ?? "pack=25&delay=6000";
const RUNS = Number(process.env.RUNS ?? 3);
const WAIT_MS = Number(process.env.WAIT_MS ?? 3000);
const RECORD = process.env.RECORD;

/** Writes the screencast's frames as a video that keeps each frame for the time it was on screen. */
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
    ["-y", "-f", "concat", "-safe", "0", "-i", join(dir, "list.txt"), "-vf", even, "-fps_mode", "vfr", "-pix_fmt", "yuv420p", file],
    { stdio: "ignore" },
  );
  rmSync(dir, { recursive: true });
}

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
    const scene = window.__rip3d?.scene;
    const phase = overlay?.dataset.phase ?? "idle";
    if (phase === "torn" && p.marks.tear === undefined) p.marks.tear = now;
    // The scene caps long frames. Measure the rendered turn on its clock, including on older builds.
    if (phase === "flip" && p.marks.identity === undefined) {
      const flip = scene.phases.find((mark) => mark.phase === "flip").startMs;
      const done = scene.phases.find((mark) => mark.phase === "done").startMs;
      if (scene.elapsedAfterTear >= flip + (done - flip) * ${FLIP.turnUntil}) p.marks.identity = now;
    }
    if (overlay?.classList.contains("handover") && p.marks.actions === undefined) p.marks.actions = now;
    const fact = [...(document.querySelector(".rip3d-details")?.children ?? [])].find((n) => !n.hidden);
    p.frames.push({
      at: now,
      ms: now - last,
      played: scene?.elapsedAfterTear ?? 0,
      phase: phase === "wind" && !scene?.hasCard && scene?.elapsedAfterTear === ${HOLD_AT_MS} ? "wait" : phase,
      ...(fact ? { fact: fact.textContent.replace(/\s+/g, " ").trim(), opacity: Number(fact.style.opacity) } : {}),
    });
    last = now;
    if (p.marks.gone === undefined) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
})()`;

const summary = (frames) => {
  const ms = frames.map((f) => f.ms).sort((a, b) => a - b);
  const q = (p) => (ms.length ? Math.round(ms[Math.min(ms.length - 1, Math.floor(p * ms.length))] * 10) / 10 : null);
  return { frames: ms.length, p95: q(0.95), max: q(1), over33: ms.filter((m) => m > 33).length, over50: ms.filter((m) => m > 50).length };
};

// How long each fact before the reveal (Year, Condition, Rarity) is on screen, and how long at full strength.
const factTimes = (frames) => {
  const facts = new Map();
  for (const f of frames) {
    if (f.fact === undefined) continue;
    const t = facts.get(f.fact) ?? { shownMs: 0, readableMs: 0 };
    t.shownMs += f.ms;
    if (f.opacity >= 0.95) t.readableMs += f.ms;
    facts.set(f.fact, t);
  }
  return [...facts].map(([fact, t]) => ({ fact, shownMs: Math.round(t.shownMs), readableMs: Math.round(t.readableMs) }));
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
  await sleep(3000);
  // a dev server that has just started may reload the page once: wait for the button again right before pressing it
  if (!(await waitFor(`!!document.querySelector(".rip3d-dev-rest .btn")`, 60_000, 100))) throw new Error("no Rip button");
  await js(RECORDER);
  await js(`document.querySelector(".rip3d-dev-rest .btn").click()`);
  if (!(await waitFor(`window.__frames.marks.scene !== undefined`, 30_000, 50))) {
    await tab.close();
    throw new Error("the 3D pack never showed");
  }
  const prompt = `(() => { const h = document.querySelector(".rip3d-hint"); return !!h && getComputedStyle(h).opacity === "1"; })()`;
  if (!(await waitFor(prompt, 30_000, 50))) throw new Error("the tear prompt never showed");
  await sleep(WAIT_MS);
  const line = await js(`({ ...window.__rip3d.scene.tearLineOnScreen(), w: innerWidth, h: innerHeight })`);
  const y = line.y * line.h + 12;
  const x0 = line.left * line.w + 8;
  const x1 = line.right * line.w - 8;
  const shots = [];
  if (RECORD) {
    tab.on((m) => {
      if (m.method !== "Page.screencastFrame") return;
      shots.push({ at: m.params.metadata.timestamp, data: m.params.data });
      void send("Page.screencastFrameAck", { sessionId: m.params.sessionId });
    });
    await send("Page.startScreencast", { format: "jpeg", quality: 70 });
  }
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
  if (RECORD) {
    await send("Page.stopScreencast");
    writeVideo(shots, RECORD);
  }
  const { frames, marks } = await js(`window.__frames`);
  const part = (from, to) => frames.filter((f) => f.at > from && f.at <= to);
  const byPhase = (...names) => frames.filter((f) => names.includes(f.phase) && f.at >= marks.tear && f.at < marks.gone);
  if (!marks.tear || !marks.identity || !marks.actions) throw new Error("missing tear, face or handover marker");
  runs.push({
    msToIdentity: Math.round(marks.identity - marks.tear),
    msToActions: Math.round(marks.actions - marks.tear),
    deliveryWaitMs: Math.round(byPhase("wait").reduce((sum, f) => sum + f.ms, 0)),
    phases: {
      idle: summary(part(marks.scene, marks.finger)),
      tear: summary(byPhase("torn", "wind")),
      waiting: summary(byPhase("wait")),
      release: summary(byPhase("burst", "rise")),
      details: summary(byPhase("details")),
      landing: summary(byPhase("flip", "done")),
    },
    run,
    msToScene: Math.round(marks.scene - marks.overlay),
    msFingerToGone: Math.round(marks.gone - marks.finger),
    start: summary(part(marks.overlay, marks.scene)),
    wait: summary(part(marks.scene, marks.finger)),
    tear: summary(part(marks.finger, marks.gone)),
    burst: summary(frames.filter((f) => f.played >= 2000 && f.played <= 3400)),
    facts: factTimes(frames),
  });
  console.log(JSON.stringify(runs.at(-1)));
  await tab.close();
}
const ua = "measured with the dev rip screen";
const report = { base: BASE, query: QUERY, waitMs: WAIT_MS, note: ua, runs };
if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify(report, null, 2));
