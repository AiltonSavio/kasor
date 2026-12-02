// A real-browser check that the pack plainly opens its own screen (ticket 124), at a phone size by touch and at 1440x900 by
// mouse: the carousel's label names Enter; the middle pack carries its cue, clear of the dots and inside the window; a tap on
// the middle pack, a tap on the cue, a click on the title's name and Enter each open the pack's screen; a swipe, from the
// pack or from the cue, changes the pack and opens nothing. With a mouse, the middle pack lifts and takes its gold rim under
// the pointer and the cursor stays the carousel's grab cursor; a touch screen gets no hover.
//
//   BASE_URL=http://localhost:3112 [PAGE=/] [SHOT_DIR=<folder>] node scripts/check-pack-opens.mjs
//
// The dev server must already be running. The page is the fixture first screen (`/dev/screens/home`), which needs no live
// data; `PAGE=/` checks the live one. Starts its own headless Chromium. Exits 1 if any check fails.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { attachTab, sleep, startChromium, WITH_MOUSE } from "./cdp.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:3112";
const PAGE = process.env.PAGE ?? "/dev/screens/home";
const SHOTS = process.env.SHOT_DIR;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};

const chromium = await startChromium({ name: "pack-opens", args: [WITH_MOUSE] });
const tab = await attachTab(chromium.cdpUrl, "about:blank");

const TITLE = `document.querySelector(".pack-info .pack-title")?.textContent.trim()`;
const SETTLED = `!!document.querySelector(".pack-info .pack-title-link") && [...document.querySelectorAll(".pack-lift.selected img")].every((i) => i.complete)`;

/** Opens the first screen fresh, on its first pack, and waits until it answers a tap. */
async function home() {
  // forget the last pack before the screen reads it: the cookie, and this tab's own note, from a page of the same site
  await tab.send("Network.clearBrowserCookies");
  await tab.send("Page.navigate", { url: `${BASE}/offline.html` });
  await tab.waitFor(`location.pathname === "/offline.html" && document.readyState === "complete"`, 30_000);
  await tab.js("sessionStorage.clear()");
  await tab.send("Page.navigate", { url: `${BASE}${PAGE}` });
  if (!(await tab.waitFor(SETTLED, 90_000))) throw new Error(`${PAGE} never showed a pack`);
  // hydrated: React has put its handlers on the carousel
  await tab.waitFor(`Object.keys(document.querySelector(".carousel-viewport")).some((k) => k.startsWith("__reactProps"))`, 60_000);
  await sleep(1200);
  return JSON.parse(
    await tab.js(`JSON.stringify({ title: ${TITLE}, href: document.querySelector(".pack-info .pack-title-link").getAttribute("href") })`),
  );
}

/** Where things stand, in CSS pixels. */
const GEOMETRY = `(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
  return JSON.stringify({
    pack: box(document.querySelector(".pack-lift.selected .pack-img")),
    cue: box(document.querySelector(".pack-cue")),
    dots: box(document.querySelector(".dots")),
    view: box(document.querySelector(".carousel-viewport")),
    step: document.querySelector(".carousel-step").getBoundingClientRect().width,
    // a point on the name's own letters, away from the arrow
    name: (() => { const range = document.createRange(); range.selectNodeContents(document.querySelector(".pack-info .pack-title").firstChild); return box(range); })(),
    neighbour: (() => {
      const chosen = Number(document.querySelector(".pack-lift.selected").closest(".carousel-item").dataset.pack);
      const el = document.querySelector(\`.carousel-item[data-pack='\${chosen + 1}'] .pack-img\`) ?? document.querySelector(\`.carousel-item[data-pack='\${chosen - 1}'] .pack-img\`);
      return el ? box(el) : null;
    })(),
    // what a press at the cue's centre lands on: the cue itself, not the pack's box behind it
    cueOnTop: (() => { const r = document.querySelector(".pack-cue").getBoundingClientRect(); return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest(".pack-cue"); })(),
    width: innerWidth,
  });
})()`;
const geometry = async () => JSON.parse(await tab.js(GEOMETRY));

const opened = (href) => tab.waitFor(`location.pathname === ${JSON.stringify(href)}`, 30_000);
/** True when the address has not left the first screen a moment later. */
const stayed = async () => {
  await sleep(1500);
  return (await tab.js("location.pathname")) === new URL(`${BASE}${PAGE}`).pathname;
};

// The desktop first: once touch has been switched on, the browser never reports its mouse again.
const sizes = [
  { name: "desktop", touch: false, metrics: { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false } },
  { name: "phone", touch: true, metrics: { width: 390, height: 844, deviceScaleFactor: 3, mobile: true } },
];

for (const size of sizes) {
  const at = (label) => `${size.name}: ${label}`;
  await tab.send("Emulation.setDeviceMetricsOverride", size.metrics);
  await tab.send("Emulation.setTouchEmulationEnabled", { enabled: size.touch, maxTouchPoints: 5 });

  /** A press and release at one point, by finger or by mouse. */
  const press = async (x, y) => {
    if (size.touch) return tab.tapAt(x, y);
    await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await tab.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
    await tab.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
  };
  /** A slow drag of most of a step to the left, from a point. */
  const swipe = async (x, y, distance) => {
    const move = (type, px) =>
      size.touch
        ? tab.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: px, y, id: 1 }] })
        : tab.send("Input.dispatchMouseEvent", { type, x: px, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
    const [down, moved, up] = size.touch ? ["touchStart", "touchMove", "touchEnd"] : ["mousePressed", "mouseMoved", "mouseReleased"];
    await move(down, x);
    for (let i = 1; i <= 24; i++) {
      await move(moved, x - (distance * i) / 24);
      await sleep(16);
    }
    for (let i = 0; i < 6; i++) {
      await move(moved, x - distance);
      await sleep(30);
    }
    await move(up, x - distance);
  };

  // what the screen says
  let first = await home();
  let g = await geometry();
  const label = await tab.js(`document.querySelector(".carousel-viewport").getAttribute("aria-label")`);
  check(at("the carousel's label says Enter opens the pack"), /Enter to open the pack/.test(label), label);
  const cueText = await tab.js(`document.querySelector(".pack-cue").textContent.trim()`);
  check(at(`the middle pack shows its cue`), cueText === "See what's inside", cueText);
  check(
    at("the cue stands under the pack, above the dots, inside the window"),
    g.cue.top >= g.pack.bottom - 1 && g.cue.bottom <= g.dots.top + 1 && g.cue.left >= 0 && g.cue.right <= g.width && Math.abs(g.cue.x - g.pack.x) <= 1,
    `pack ends ${g.pack.bottom.toFixed(0)}, cue ${g.cue.top.toFixed(0)} to ${g.cue.bottom.toFixed(0)}, dots from ${g.dots.top.toFixed(0)}`,
  );
  const arrow = JSON.parse(
    await tab.js(`(() => {
      const link = document.querySelector(".pack-info .pack-title a[href]");
      const svg = link?.querySelector("svg")?.getBoundingClientRect();
      const lines = document.createRange();
      lines.selectNodeContents(document.querySelector(".pack-info .pack-title").firstChild);
      const last = [...lines.getClientRects()].at(-1);
      return JSON.stringify(svg ? { width: svg.width, right: svg.right, afterName: svg.left >= last.right && svg.top >= last.top && svg.bottom <= last.bottom } : null);
    })()`),
  );
  check(
    at("the title is a link with an arrow, after the name's last word and inside the window"),
    !!arrow && arrow.width > 8 && arrow.afterName && arrow.right <= g.width,
    `${first.href}, ${JSON.stringify(arrow)}`,
  );
  if (SHOTS) await tab.shot(join(SHOTS, `pack-opens-${size.name}.png`));

  // each way in opens the pack's screen
  await press(g.pack.x, g.pack.y);
  check(at("a tap on the middle pack opens the pack's screen"), await opened(first.href), await tab.js("location.pathname"));

  first = await home();
  g = await geometry();
  await press(g.cue.x, g.cue.y);
  check(at("a tap on the cue itself opens the pack's screen"), g.cueOnTop && (await opened(first.href)), `cue on top ${g.cueOnTop}, at ${await tab.js("location.pathname")}`);

  first = await home();
  g = await geometry();
  await press(g.name.x, g.name.y);
  check(at("a click on the title's name opens the pack's screen"), await opened(first.href), await tab.js("location.pathname"));

  first = await home();
  await tab.js(`document.querySelector(".carousel-viewport").focus()`);
  await tab.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await tab.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  check(at("Enter on the carousel opens the pack's screen"), await opened(first.href), await tab.js("location.pathname"));

  // a swipe chooses, and opens nothing
  for (const from of ["pack", "cue"]) {
    first = await home();
    g = await geometry();
    await swipe(g[from].x, g[from].y, g.step * 0.8);
    const kept = await stayed();
    const now = JSON.parse(await tab.js(`JSON.stringify({ title: ${TITLE}, href: document.querySelector(".pack-info .pack-title-link").getAttribute("href") })`));
    check(
      at(`a swipe from the ${from} changes the pack without opening it`),
      kept && now.title !== first.title && now.href !== first.href,
      `${first.title} → ${now.title}, at ${await tab.js("location.pathname")}`,
    );
    const cueOf = await tab.js(`document.querySelector(".pack-cue").dataset.pack === document.querySelector(".pack-lift.selected").closest(".carousel-item").dataset.pack`);
    check(at(`after the swipe from the ${from}, the cue belongs to the new middle pack`), cueOf);
  }

  // under the pointer
  first = await home();
  g = await geometry();
  const LOOK = `(() => {
    const lift = getComputedStyle(document.querySelector(".pack-lift.selected")).transform;
    return JSON.stringify({
      lifted: lift !== "none" && new DOMMatrix(lift).m42 < -1,
      // the gold rim: light around the pack beside the shadow under it
      rim: (getComputedStyle(document.querySelector(".pack-lift.selected .pack-img")).filter.match(/drop-shadow/g) ?? []).length,
      // the cursor the browser shows at the middle of the pack and of the cue: the style of the element under that point
      cursors: [".pack-lift.selected .pack-img", ".pack-cue"].map((s) => {
        const r = document.querySelector(s).getBoundingClientRect();
        return getComputedStyle(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)).cursor;
      }),
      hover: matchMedia("(hover: hover) and (pointer: fine)").matches,
    });
  })()`;
  const look = async () => JSON.parse(await tab.js(LOOK));
  const rest = await look();
  check(
    at("the cursor over the pack and its cue is the carousel's grab cursor, never the hand"),
    rest.cursors.every((c) => c === "grab"),
    rest.cursors.join(", "),
  );
  if (size.touch) {
    await tab.tapAt(g.view.left + 4, g.view.top + 4);
    await sleep(500);
    const after = await look();
    check(at("a touch screen gets no hover lift"), !after.hover && !after.lifted && after.rim === rest.rim, JSON.stringify(after));
  } else {
    check(at("at rest the middle pack is not lifted"), !rest.lifted && rest.hover, JSON.stringify(rest));
    for (const over of ["pack", "cue"]) {
      await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: g[over].x, y: g[over].y });
      await sleep(700);
      const hovered = await look();
      check(
        at(`the pointer over the ${over} lifts the middle pack and gives it its gold rim`),
        hovered.lifted && hovered.rim > rest.rim && hovered.cursors.every((c) => c === "grab"),
        JSON.stringify(hovered),
      );
      if (SHOTS && over === "pack") await tab.shot(join(SHOTS, `pack-opens-${size.name}-hover.png`));
    }
    check(at("a neighbour stands beside the middle pack"), !!g.neighbour);
    if (g.neighbour) {
      await tab.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: g.neighbour.x, y: g.neighbour.y });
      await sleep(700);
      const away = await look();
      check(at("the pointer over a neighbour leaves the middle pack down"), !away.lifted && away.rim === rest.rim, JSON.stringify(away));
    }
  }
}

await tab.close();
chromium.stop();
console.log(failed ? `${failed} check(s) failed` : "all checks passed");
process.exit(failed ? 1 : 0);
