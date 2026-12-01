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

async function waitForScene(expression, label, timeout = 25000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await evalJs(expression)) return;
    await sleep(60);
  }
  throw Error(label);
}

let visit = 0;
async function openPack(query) {
  const url = new URL("/dev/rip3d?bar=0&auto=1&" + query, base);
  // A software-GL browser can fail to make a new context straight after a long run: wait a moment and try once more.
  for (let attempt = 0; ; attempt++) {
    url.searchParams.set("visit", String(++visit));
    await send("Page.navigate", { url: url.href });
    try {
      await waitForScene(`location.href === ${JSON.stringify(url.href)} && Boolean(window.__rip3d?.scene)`,
        "A fresh pack scene did not start", attempt ? 25000 : 12000);
      return;
    } catch (error) {
      if (attempt) throw error;
      await send("Page.navigate", { url: "about:blank" });
      await sleep(2500);
    }
  }
}

async function drag(label, from, to, steps = 18, stepMs = 16, expectTear = true) {
  await openPack("pack=50");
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
  if (expectTear) await waitForScene("!document.querySelector('.rip3d')", label + " never reached Reveal", 18000);
  else await sleep(1000);
  const end = await evalJs("({ phase: document.querySelector('.rip3d') ? (document.querySelector('.rip3d').dataset.phase ?? 'idle') : 'gone', scrollY: window.scrollY, gone: !document.querySelector('.rip3d') })");
  const torn = phase !== "idle" && phase !== "none";
  return { label, expectTear, phaseAfterDrag: phase, ...end, torn, ok: expectTear ? torn && end.gone : !torn && !end.gone && end.scrollY === 0 };
}

/** The seal splits under the finger: at three finger positions the visible tear front is where the finger is. */
async function tracking() {
  await openPack("pack=50");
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

/** The teal pack makes premature amber tape visible in a canvas readback, even when the CSS crown is hidden. */
async function revealCrown() {
  await openPack("manual=1&pack=25");
  await evalJs("window.__rip3d.advance(0)");
  await waitForScene("window.__rip3d.scene.hasCard", "The card texture did not load");
  const before = await evalJs(`(() => {
    const rip = window.__rip3d;
    rip.rip();
    for (let i = 0; i < 60 && rip.scene.rippedAtMs === null; i++) rip.advance(40);
    if (rip.scene.rippedAtMs === null) throw Error("The manual tear never completed");
    const canvas = document.createElement("canvas");
    canvas.width = 130;
    canvas.height = 281;
    const ctx = canvas.getContext("2d", {willReadFrequently: true});
    let packAmber = 0;
    let painted = 0;
    let fragmentsWithSlab = false;
    // the share of the 3D canvas painted near white at the glow's peak (the page's own flash is check-motion.mjs RIP_STAGE's)
    let whiteShare = 1;
    let slabEverMissing = false;
    let biggestJump = 0;
    let previous;
    let crownVisible = false;
    const details = [];
    for (const ms of [1250, 2100, 2450, 2900, 3300, 4500, 5700, 6900, 8300]) {
      // The slab that came out of the pack is the slab that stays: from the burst on it is always there, and it never jumps.
      while (ms > rip.scene.playedMs + 0.001) {
        rip.advance(Math.min(40, ms - rip.scene.playedMs));
        if (rip.scene.playedMs >= 2200) {
          const c = rip.scene.card;
          if (!c.visible) slabEverMissing = true;
          else {
            const now = [c.position.x, c.position.y, c.position.z, c.scale.x * 2];
            if (previous) biggestJump = Math.max(biggestJump, ...now.map((v, i) => Math.abs(v - previous[i])));
            previous = now;
          }
        }
      }
      for (let i = 0; i < 80 && ms - rip.scene.playedMs > 0.001; i++) {
        rip.advance(Math.min(120, ms - rip.scene.playedMs));
      }
      if (Math.abs(ms - rip.scene.playedMs) > 0.001) throw Error("Could not reach frame " + ms);
      const root = document.querySelector(".rip3d");
      crownVisible ||= getComputedStyle(document.querySelector(".stage .ring")).visibility === "visible";
      if (ms > 7500) continue;
      ctx.drawImage(root.querySelector("canvas"), 0, 0, canvas.width, canvas.height);
      const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let amber = 0;
      let nearWhite = 0;
      for (let i=0; i<px.length; i+=4) {
        if (px[i+3]>210) painted++;
        if (px[i]>235 && px[i+1]>235 && px[i+2]>235 && px[i+3]>210) nearWhite++;
        if (px[i]>235 && Math.abs(px[i+1]-181)<18 && Math.abs(px[i+2]-42)<18 && px[i+3]>210) amber++;

      }
      if (ms === 2900) whiteShare = nearWhite / (px.length / 4);
      if (ms === 2450) fragmentsWithSlab = rip.scene.fragments.group.visible && rip.scene.card.visible && Math.cos(rip.scene.card.rotation.y) < 0;
      if (ms < 3050) packAmber += amber;
      if (ms === 4500 || ms === 5700 || ms === 6900) {
        const fact = root.querySelector(".rip3d-details > :not([hidden])");
        details.push({label: fact?.firstElementChild.textContent, value: fact?.lastElementChild.textContent,
          visible: fact && Number(getComputedStyle(fact).opacity) > 0.9,
          back: rip.scene.card.visible && Math.cos(rip.scene.card.rotation.y) < -0.9, amber});
      }
    }
    for (let i=0; i<8; i++) rip.advance(120);
    return {packAmber, fragmentsWithSlab, whiteShare, slabEverMissing, biggestJump, details, painted, crownVisible};
  })()`);
  await waitForScene(`!document.querySelector(".rip3d") &&
    getComputedStyle(document.querySelector(".stage .ring")).visibility === "visible" &&
    !!document.querySelector(".ring-spin")`, "The face-up Reveal never showed its ticker", 5000);
  return { label: "the slab comes out of the foil and never pops in, its glow never whitens the frame, three details with an orbit, then the face-up crown", before,
    ok: before && before.painted > 100 && before.packAmber < 10 && before.fragmentsWithSlab &&
      before.whiteShare < 0.25 && !before.slabEverMissing && before.biggestJump < 0.9 && !before.crownVisible && before.details.length === 3 &&
      before.details.every((d, i) => d.visible && d.back && d.amber > 40 &&
        d.label === ["Year", "Condition", "Rarity"][i] && d.value === ["2026", "Gem MT 10", "Common"][i]) };

}

/**
 * Hitches on a phone came from work done for the first time in the middle of the sequence: a program compiled, a texture or
 * buffer uploaded. The scene warms everything before the tear. This runs the whole sequence on a fixed clock and fails when
 * any frame after the first creates a GPU program, texture or geometry, or spends more than the budget in script.
 * (Render time is not counted: this browser draws in software.)
 */
async function frameBudget() {
  await openPack("manual=1&pack=50");
  await evalJs("window.__rip3d.advance(0)");
  await waitForScene("window.__rip3d.scene.hasCard", "The card texture did not load");
  const r = await evalJs(`(() => {
    const rip = window.__rip3d;
    rip.rip();
    for (let i = 0; i < 80 && rip.scene.rippedAtMs === null; i++) rip.advance(16);
    const from = window.__ripStats.samples.length;
    let guard = 0;
    while (document.querySelector(".rip3d") && guard++ < 1200) rip.advance(16);
    const frames = window.__ripStats.samples.slice(from);
    const created = frames.filter((f) => f.newPrograms > 0 || f.newTextures > 0 || f.newGeometries > 0);
    return { frames: frames.length, created: created.map((f) => f.phase + "@" + Math.round(f.played)).slice(0, 8),
      worstScriptMs: Math.round(Math.max(...frames.map((f) => f.updateMs))) };
  })()`);
  return { label: "no frame creates a program, texture or buffer, and none spends over 40 ms in script", ...r,
    ok: r.frames > 300 && r.created.length === 0 && r.worstScriptMs < 40 };
}

/**
 * After the hand-over the Card's screen belongs to the Player: its buttons must be what is under a finger, 100 ms after the hand-over
 * begins and after the overlay has gone, and a real tap on Keep must reach it. Before it, the overlay still takes the tear.
 */
async function handOverTouches() {
  await openPack("manual=1&pack=50");
  await evalJs("window.__rip3d.advance(0)");
  await waitForScene("window.__rip3d.scene.hasCard", "The card texture did not load");
  const before = await evalJs(`(() => { const o = document.querySelector(".rip3d"); const r = o.getBoundingClientRect(); const e = document.elementFromPoint(r.width / 2, r.height / 2); return !!e && !!e.closest(".rip3d"); })()`);
  await evalJs(`(() => {
    const rip = window.__rip3d;
    rip.rip();
    for (let i = 0; i < 80 && rip.scene.rippedAtMs === null; i++) rip.advance(16);
    let guard = 0;
    while (document.querySelector(".rip3d")?.dataset.phase !== "done" && guard++ < 1200) rip.advance(16);
    rip.advance(16);
    for (let i = 0; i < 5; i++) rip.advance(16);
  })()`);
  await sleep(120); // the page's own state catches up, as it would in the next frames
  const probe = `(() => {
    const keep = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Keep");
    if (!keep) return null;
    const b = keep.getBoundingClientRect();
    const e = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
    return { keepUnderFinger: e === keep || keep.contains(e), x: b.x + b.width / 2, y: b.y + b.height / 2 };
  })()`;
  const early = await evalJs(`(() => { const o = document.querySelector(".rip3d"); return { overlayStillThere: !!o, handover: o?.classList.contains("handover") ?? null, ...${probe} }; })()`);
  await evalJs("(() => { for (let i = 0; i < 60; i++) window.__rip3d.advance(16); })()");
  await waitForScene(`!document.querySelector(".rip3d")`, "The overlay was not unmounted after the fade", 5000);
  const late = await evalJs(`(() => ({ overlayGone: !document.querySelector(".rip3d"), canvases: document.querySelectorAll("canvas").length, ...${probe} }))()`);
  const r = { early, late, x: late.x, y: late.y };
  await touch("touchStart", r.x, r.y);
  await sleep(50);
  await touch("touchEnd");
  await sleep(300);
  const kept = await evalJs("window.__kept ?? 0");
  return { label: "after the hand-over the Card's buttons are under the finger and a tap on Keep works; before it the overlay takes the touches", before, ...r, kept,
    ok: before === true && r.early.handover === true && r.early.keepUnderFinger === true && r.late.overlayGone === true && r.late.canvases === 0 && r.late.keepUnderFinger === true && kept === 1 };
}

const results = [
  await revealCrown(),
  await tracking(),
  await drag("along the seal", {}, {}),
  await drag("across the middle of the pack", { y: 844 * 0.62 }, {}),
  await drag("slanted, from the seal downward", {}, { y: 844 * 0.62 }),
  await drag("a short swipe from the right corner", { x: 340 }, { x: 150 }),
  await drag("a tap", { x: 195, y: 400 }, { x: 195, y: 400 }, 1),
  await drag("a drag straight down (a scroll or pull to refresh): no tear, no scroll", { x: 195, y: 300 }, { x: 195, y: 700 }, 18, 16, false),
  await frameBudget(),
  await handOverTouches(),
];
console.log(JSON.stringify(results, null, 1));
ws.close();
const bad = results.filter((r) => !r.ok);
if (bad.length) {
  console.error(`FAIL: ${bad.map((b) => b.label).join("; ")}`);
  process.exit(1);
}
console.log("PASS: the crown appeared on Reveal, sideways swipes and taps opened the pack, and a vertical drag left the pack closed and the page still");
