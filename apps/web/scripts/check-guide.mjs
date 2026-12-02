// How it works in a real browser (ticket 50; every story since ticket 104): on each phone size every step's content block (object, numbers, title, line) is
// centred between the progress bar and Next within 24 px, each title is one line, Next stays at the same height on all six
// steps; then, with real touch input, Next, Back, a swipe either way, a tap on either side (ticket 103), Skip, the X and Got it
// do what they say; and with reduced motion nothing in the guide moves.
//
//   BASE_URL=http://localhost:3148 [SHOT_DIR=<folder>] node scripts/check-guide.mjs
//
// Starts its own headless Chromium; the dev server must already be running. It measures through the dev page
// /dev/guide/1?measure, which the phone opens too, so the browser and the Seeker are measured by the same code
// (lib/guideCentre). Exits 1 if any check fails.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openTab, sleep, startChromium } from "./cdp.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:3148";
const SHOTS = process.env.SHOT_DIR;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const LIMIT_PX = 24;
// the mockup's screen, the approved screenshots' two sizes, a Seeker-sized window in Brave (412 wide), a small phone and a
// phone on its side (where a step is taller than the screen and must scroll instead)
const VIEWPORTS = [
  [400, 850],
  [390, 844],
  [360, 640],
  [412, 800],
  [360, 568],
  [740, 360],
];

const chromium = await startChromium({ name: "guide" });
const tab = await openTab(chromium.cdpUrl, "about:blank");
const { send, js, waitFor, tap, tapAt } = tab;

let failed = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
};

const viewport = (width, height) =>
  send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true });
const load = async (path) => {
  await send("Page.navigate", { url: `${BASE}${path}` });
  await sleep(300);
};
/** The system's enlarged text, as Android applies it: every element's font size, whatever unit it was set in, times 1.2. */
const SCALE_TEXT = `(() => {
  const all = [document.documentElement, ...document.body.querySelectorAll("*")];
  const sizes = all.map((el) => parseFloat(getComputedStyle(el).fontSize));
  all.forEach((el, i) => el.style.setProperty("font-size", sizes[i] * 1.2 + "px", "important"));
})()`;
const step = () => js(`document.querySelector("dialog.story[open] .visually-hidden")?.textContent ?? null`);
const ended = () => js(`document.querySelector("#guide-ended")?.textContent ?? null`);
const settle = () => sleep(450);

// every story's dev pages (ticket 104): its path under /dev/guide, its name in the checks and its number of steps
const STORIES = [
  { at: "", name: "Borrow", steps: 6 },
  { at: "predictions/", name: "Predictions", steps: 4 },
  { at: "split/", name: "Pack Split", steps: 5 },
];

// 1. centring, one-line titles and a still Next, on every size, in every story
for (const [w, h] of VIEWPORTS) {
  await viewport(w, h);
  for (const story of STORIES) {
    const size = `${w}x${h} ${story.name}`;
    await load(`/dev/guide/${story.at}1?measure`);
    const done = await waitFor(`!!document.querySelector("#guide-measure-json")`, 60_000);
    check(`${size}: every step measured`, done);
    if (!done) continue;
    const rows = JSON.parse(await js(`document.querySelector("#guide-measure-json").textContent`));
    check(`${size}: ${story.steps} steps`, rows.length === story.steps, `${rows.length}`);
    for (const r of rows) {
      if (r.overflows) {
        check(`${size} step ${r.step}: taller than the space, it scrolls with both ends reachable`, r.reachable);
      } else {
        // a scene step's words stand under its plate, above Next (ticket 104), so only Borrow's steps are centred
        if (!r.scene) check(`${size} step ${r.step}: centred within ${LIMIT_PX} px`, Math.abs(r.offset) <= LIMIT_PX, `${r.offset} px`);
        check(`${size} step ${r.step}: nothing reaches the head row or Next`, r.clear);
      }
      check(`${size} step ${r.step}: the title is one line`, r.titleLines === 1, `${r.titleLines} lines`);
      check(`${size} step ${r.step}: the title fits the width`, r.titleFits);
    }
    const tops = new Set(rows.map((r) => r.nextTop));
    check(`${size}: Next at the same height on every step`, tops.size === 1, [...tops].join(", "));
    if (w < h && story.at === "") {
      await load("/dev/guide/2");
      await waitFor(`!!document.documentElement.dataset.guideReady`);
      const lines = await js(`new Set([...document.querySelectorAll(".g-labels li")].map((l) => Math.round(l.getBoundingClientRect().top))).size`);
      check(`${w}x${h}: Keep, Sell for $51 and Borrow on one line`, lines === 1, `${lines} lines`);
    }
    if (SHOTS) {
      for (let i = 1; i <= story.steps; i++) {
        await load(`/dev/guide/${story.at}${i}`);
        await waitFor(`!!document.querySelector("dialog.story[open]")`);
        await js(`Promise.all([...document.images].map((i) => i.decode().catch(() => {})))`);
        await settle();
        await tab.shot(join(SHOTS, `guide-${story.at.replace("/", "-")}${i}-${w}x${h}.png`));
      }
    }
  }
}

// 1b. the same sizes with the text at 120%: a title may wrap (balanced, at most two lines, never past the column), the head row
// keeps its X on screen, and a step fits centred or scrolls with both ends reachable; nothing is cut off or overlaps
for (const [w, h] of VIEWPORTS) {
  await viewport(w, h);
  for (const story of STORIES) {
    for (let i = 1; i <= story.steps; i++) {
      await load(`/dev/guide/${story.at}${i}`);
      await waitFor(`!!document.querySelector("dialog.story[open]") && !!window.measureGuide`);
      await js(`Promise.all([...document.images].map((i) => i.decode().catch(() => {})))`);
      await settle();
      await js(SCALE_TEXT);
      await settle();
      const r = await js(`window.measureGuide()`);
      const x = await js(`(() => { const r = document.querySelector(".story-x").getBoundingClientRect(); return r.right <= innerWidth + 0.5 && r.left >= 0; })()`);
      const tag = `${w}x${h} ${story.name} at 120% text, step ${i}`;
      check(`${tag}: the X stays on screen`, x);
      check(`${tag}: the title fits the width in at most two lines`, r.titleFits && r.titleLines <= 2, `${r.titleLines} lines`);
      if (r.overflows) check(`${tag}: taller than the space, it scrolls with both ends reachable`, r.reachable);
      else {
        if (!r.scene) check(`${tag}: centred within ${LIMIT_PX} px`, Math.abs(r.offset) <= LIMIT_PX, `${r.offset} px`);
        check(`${tag}: nothing reaches the head row or Next`, r.clear);
      }
      if (SHOTS && (w === 360 || w === 740)) await tab.shot(join(SHOTS, `guide-${story.at.replace("/", "-")}${i}-${w}x${h}-text120.png`));
    }
  }
}

// 2. the controls, with real touch input, at the mockup's size
await viewport(400, 850);
await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
const swipe = async (fromX, toX, y = 420) => {
  await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: fromX, y }] });
  for (let i = 1; i <= 6; i++)
    await send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: fromX + ((toX - fromX) * i) / 6, y: y + i }],
    });
  await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await settle();
};

await load("/dev/guide/1");
await waitFor(`!!document.querySelector("dialog.story[open]")`);
check("step 1 reserves Back’s place and keeps it hidden and inert", await js(`(() => {
  const back = document.querySelector('button[aria-label="Back"]');
  return back?.inert && getComputedStyle(back).visibility === "hidden" && back.getBoundingClientRect().width > 0;
})()`));
await tap(`document.querySelector(".story-next")`);
await settle();
check("a tap on Next goes to step 2", (await step())?.startsWith("Step 2 of 6"), await step());
check("Back is the shared quiet button with a 48 px touch target", await js(`(() => {
  const back = document.querySelector('button[aria-label="Back"]');
  const box = back?.getBoundingClientRect();
  return back?.matches(".btn.quiet") && !back.inert && box.width >= 48 && box.height >= 48;
})()`));
await tap(`document.querySelector('button[aria-label="Back"]')`);
await settle();
check("a tap on Back returns to step 1", (await step())?.startsWith("Step 1 of 6"), await step());
await swipe(330, 80);
check("a swipe to the left goes to step 2", (await step())?.startsWith("Step 2 of 6"), await step());
await swipe(80, 330);
check("a swipe to the right goes back to step 1", (await step())?.startsWith("Step 1 of 6"), await step());
await swipe(80, 330);
check("a swipe to the right on step 1 stays there and keeps it open", (await step())?.startsWith("Step 1 of 6"), await step());
await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 200, y: 300 }] });
await send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 190, y: 520 }] });
await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
await settle();
check("an up-and-down move is not a swipe", (await step())?.startsWith("Step 1 of 6"), await step());

await load("/dev/guide/6");
await waitFor(`!!document.querySelector("dialog.story[open]")`);
await swipe(330, 80);
check("a swipe to the left on the last step does not finish it", (await ended()) === null && (await step())?.startsWith("Step 6 of 6"));
check("the last step's button says Got it", (await js(`document.querySelector(".story-next").textContent`)) === "Got it");
await tap(`document.querySelector(".story-next")`);
check("Got it finishes it", await waitFor(`document.querySelector("#guide-ended")?.textContent === "finished"`, 3000));

await load("/dev/guide/3");
await waitFor(`!!document.querySelector("dialog.story[open]")`);
await tap(`document.querySelector(".story-skip")`);
check("Skip skips it", await waitFor(`document.querySelector("#guide-ended")?.textContent === "skipped"`, 3000));

await load("/dev/guide/4");
await waitFor(`!!document.querySelector("dialog.story[open]")`);
await tap(`document.querySelector(".story-x")`);
check("the X closes it (before a purchase: cancelled)", await waitFor(`document.querySelector("#guide-ended")?.textContent === "cancelled"`, 3000));

await load("/dev/guide/2");
await waitFor(`!!document.querySelector("dialog.story[open]")`);
check("the choices under the Card are labels, not buttons", await js(`!document.querySelector(".g-labels button, .g-labels a, .g-labels [role=button]")`));

// 2b. tap to move (ticket 103), at a phone's size: the left third is Back, the rest Next, and a tap never finishes it
await viewport(390, 844);
const at = async (n) => (await step())?.startsWith(`Step ${n} of 6`) && (await ended()) === null;
const tapSide = async (x, y = 300) => {
  await tapAt(x, y);
  await settle();
};
await load("/dev/guide/2");
// the page's handlers are attached once it has set measureGuide (an effect): a tap before that is lost
await waitFor(`!!document.querySelector("dialog.story[open]") && !!window.measureGuide`);
await tapSide(60);
check("390x844: a tap on the left third goes back (step 2 to 1)", await at(1), await step());
await tapSide(60);
check("390x844: a tap on the left third of step 1 stays there and keeps it open", await at(1), await step());
await tapSide(330);
check("390x844: a tap on the right goes forward (step 1 to 2)", await at(2), await step());
await tapSide(200);
check("390x844: a tap in the middle goes forward too (step 2 to 3)", await at(3), await step());
const [lx, ly] = await js(`(() => { const r = document.querySelector(".story-title").getBoundingClientRect(); return [r.right - 4, r.top + r.height / 2]; })()`);
await tapSide(lx, ly);
check("390x844: a tap on the step's words moves by its side too (step 3 to 4)", await at(4), await step());
await tap(`document.querySelector(".story-next")`);
await settle();
check("390x844: a tap on Next moves one step, not two", await at(5), await step());
await tap(`document.querySelector('button[aria-label="Back"]')`);
await settle();
check("390x844: a tap on Back moves one step, not two", await at(4), await step());
await load("/dev/guide/6");
await waitFor(`!!document.querySelector("dialog.story[open]")`);
await tapSide(330);
await tapSide(200, 600);
check("390x844: taps on the right of the last step do not finish it", await at(6), await step());
await tap(`document.querySelector(".info-btn")`);
await settle();
check("390x844: a tap on the (i) opens it and stays on the step", (await at(6)) && (await js(`document.querySelector(".info-btn").getAttribute("aria-expanded")`)) === "true");
await tapSide(60, 200);
check("390x844: a tap beside the open (i) only closes it", (await at(6)) && (await js(`document.querySelector(".info-btn").getAttribute("aria-expanded")`)) === "false", await step());
await tapSide(60, 200);
check("390x844: with the (i) closed, a tap on the left third goes back (step 6 to 5)", await at(5), await step());
await swipe(330, 80);
check("390x844: swiping still works beside the taps", await at(6), await step());
await tap(`document.querySelector(".story-next")`);
check("390x844: Got it still finishes it", await waitFor(`document.querySelector("#guide-ended")?.textContent === "finished"`, 3000));
if (SHOTS) {
  await load("/dev/guide/1");
  await waitFor(`!!document.documentElement.dataset.guideReady`);
  await tab.shot(join(SHOTS, "guide-1-390x844-tap.png"));
}
await viewport(400, 850);
// a step taller than a phone on its side scrolls under a finger moving up (the sideways-swipe guard leaves that alone)
await viewport(740, 360);
await load("/dev/guide/3");
await waitFor(`!!document.querySelector("dialog.story[open]")`);
await settle();
const [bodyTop, bodyBottom] = await js(`(() => { const r = document.querySelector(".story-body").getBoundingClientRect(); return [r.top, r.bottom]; })()`);
const fromY = bodyBottom - 10;
await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 370, y: fromY }] });
for (let i = 1; i <= 8; i++)
  await send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: 370 + i, y: fromY - ((fromY - bodyTop - 10) * i) / 8 }],
  });
await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
await sleep(800);
const scrolled = await js(`document.querySelector(".story-body").scrollTop`);
check("740x360 step 3: a finger moving up scrolls the step", scrolled > 20, `${scrolled} px`);
// a quick flick down, then a tap while the step still scrolls: the tap stops the scroll and stays on the step
const midY = (bodyTop + bodyBottom) / 2;
await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 600, y: bodyTop + 10 }] });
for (let i = 1; i <= 4; i++)
  await send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: 600, y: bodyTop + 10 + ((bodyBottom - bodyTop - 20) * i) / 4 }],
  });
await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
await tapAt(600, midY);
await settle();
check("740x360 step 3: a tap that stops the step's scroll does not move it", (await step())?.startsWith("Step 3 of 6"), await step());
await sleep(400);
await tapAt(600, midY);
await settle();
check("740x360 step 3: once still, a tap on the right moves on", (await step())?.startsWith("Step 4 of 6"), await step());
await viewport(400, 850);
await send("Emulation.setTouchEmulationEnabled", { enabled: false });

// 2c. tap to move in a story offered on a first visit (ticket 104): the same zones, and no Skip in its head row
await viewport(390, 844);
await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
await load("/dev/guide/predictions/2");
await waitFor(`!!document.querySelector("dialog.story[open]") && !!window.measureGuide`);
check("Predictions: Skip in the head row, as on its accepted cover", await js(`!!document.querySelector("dialog.story .story-skip")`));
await tapAt(60, 300);
await settle();
check("Predictions 390x844: a tap on the left third goes back (step 2 to 1)", (await step())?.startsWith("Step 1 of 4"), await step());
await tapAt(330, 300);
await settle();
check("Predictions 390x844: a tap on the right goes on (step 1 to 2)", (await step())?.startsWith("Step 2 of 4"), await step());
await load("/dev/guide/split/5");
await waitFor(`!!document.querySelector("dialog.story[open]") && !!window.measureGuide`);
await tapAt(330, 300);
await settle();
check("Pack Split 390x844: a tap on the right of the last step does not finish it", (await step())?.startsWith("Step 5 of 5") && (await ended()) === null, await step());
await send("Emulation.setTouchEmulationEnabled", { enabled: false });
await viewport(400, 850);

// 3. reduced motion: only a short fade, nothing that moves
await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
await load("/dev/guide/1");
await waitFor(`!!document.querySelector("dialog.story[open]")`);
await js(`document.querySelector(".story-next").click()`);
const moving = await js(`JSON.stringify(document.querySelector("dialog.story").getAnimations({ subtree: true }).filter((a) => {
  const frames = a.effect?.getKeyframes?.() ?? [];
  return frames.some((f) => f.transform && f.transform !== "none") || (a.transitionProperty ?? "") === "transform";
}).map((a) => a.animationName ?? a.transitionProperty))`);
check("reduced motion: nothing in the guide moves", moving === "[]", moving);

// 4. the first time a Player opens Predictions or Pack Split, its story is offered once (ticket 104): closing it with the X counts
// as seen, so the next visit opens the screen; a page of another feature offers nothing
await send("Emulation.setEmulatedMedia", { features: [] });
const storyShown = () => waitFor(`!!document.querySelector("dialog.story[open]")`, 30_000);
const storyTitle = () => js(`document.querySelector("dialog.story[open] .story-title")?.textContent ?? null`);
for (const [path, title, key] of [
  ["/predictions", "Pick a side", "predictions"],
  ["/packs/pokemon_25/split", "Split a pack, one Card", "split"],
]) {
  await js(`localStorage.removeItem("card-margin:guide-seen:${key}"); 1`);
  await load(path);
  check(`first visit to ${path}: its story opens`, (await storyShown()) && (await storyTitle()) === title, await storyTitle());
  await js(`document.querySelector("dialog.story .story-x").click()`);
  await settle();
  check(`${path}: the X closes it and marks it seen`, (await js(`localStorage.getItem("card-margin:guide-seen:${key}")`)) === "1");
  await load(path);
  await sleep(2500);
  check(`second visit to ${path}: no story`, !(await js(`!!document.querySelector("dialog.story[open]")`)));
}
// an offered story closes when the Player goes back, and counts as seen
await load("/cards");
await sleep(1500);
await js(`localStorage.removeItem("card-margin:guide-seen:predictions"); 1`);
await js(`document.querySelector('a[href="/predictions"]').click()`);
check("a first visit to /predictions by its link: the story opens", await storyShown());
await js(`history.back()`);
await sleep(1500);
check(
  "Back from it: the story closes and is not offered again",
  !(await js(`!!document.querySelector("dialog.story[open]")`)) && (await js(`localStorage.getItem("card-margin:guide-seen:predictions")`)) === "1",
);
await js(`localStorage.clear(); 1`);
await load("/cards");
await sleep(2500);
check("a first visit to Your Cards offers no story (Borrow waits for the first purchase)", !(await js(`!!document.querySelector("dialog.story[open]")`)));

// 5. the footer's "How it works" links each open their own story (ticket 125), whatever screen the Player is on
await load("/cards");
// the links are in the server's HTML: wait until React has taken them over, or the click does nothing
await waitFor(`(() => { const b = document.querySelector(".site-foot .foot-links button"); return !!b && Object.keys(b).some((k) => k.startsWith("__reactProps")); })()`, 30_000);
for (const [feature, title] of [
  ["Borrow", "Rip a pack, get one Card"],
  ["Predictions", "Pick a side"],
  ["Pack Split", "Split a pack, one Card"],
]) {
  const opened = await js(`(() => {
    const link = [...document.querySelectorAll(".site-foot .foot-links button")].find((b) => b.textContent === "How it works: ${feature}");
    link?.click();
    return !!link;
  })()`);
  check(`the footer's "How it works: ${feature}" opens its story`, opened && (await storyShown()) && (await storyTitle()) === title, await storyTitle());
  await js(`document.querySelector("dialog.story .story-x")?.click()`);
  await settle();
}

await tab.close();
await chromium.stop();
console.log(failed ? `${failed} check(s) failed` : "all guide checks passed");
process.exit(failed ? 1 : 0);
