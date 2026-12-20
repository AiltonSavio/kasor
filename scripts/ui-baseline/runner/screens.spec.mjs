import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { inspect, watch } from "./rules.mjs";

const run = process.env.UI_BASELINE_RUN;
const plan = JSON.parse(readFileSync(`${run}/plan.json`, "utf8"));
const only = new Set(plan.only);
mkdirSync(`${run}/rules`, { recursive: true });

// Runs in the page before its own scripts: Math.random becomes mulberry32 from a fixed seed.
function seededRandom(seed) {
  let a = seed >>> 0;
  Math.random = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Every screen is photographed and checked against the rules at "viewports", and only checked at "ruleViewports".
const sizes = [...plan.viewports.map((v) => ({ ...v, shot: true })), ...plan.ruleViewports.map((v) => ({ ...v, shot: false }))];

for (const screen of plan.screens) {
  for (const { width, height, shot } of sizes) {
    const id = `${screen.name}-${width}x${height}`;
    const title = shot ? `${id}.png` : id;
    if (!only.has(title)) continue;
    test(title, async ({ browser }) => {
      // A phone held sideways is wider than 600, so the short side decides.
      const phone = Math.min(width, height) < 600;
      // "clockRuns" is true for every screen, or a regex of the screens it is for.
      const clockRuns = typeof plan.clockRuns === "string" ? new RegExp(plan.clockRuns).test(screen.name) : Boolean(plan.clockRuns);
      const context = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone, reducedMotion: clockRuns ? "reduce" : "no-preference" });
      if (plan.seed != null) await context.addInitScript(seededRandom, plan.seed);
      // A context left open keeps its pages in memory: a run that approves every screen never restarts its
      // workers, and 218 open contexts outgrew a 3G cap.
      try {
        const page = await context.newPage();
        const seen = watch(page);
        // A clock that never moves stops every animation timed in JavaScript at its first frame. With "clockRuns" time
        // runs from ten minutes before "clock" while the screen loads, and stops at "clock" once it has settled.
        const stopAt = plan.clock ? new Date(plan.clock) : null;
        if (stopAt && clockRuns) await page.clock.install({ time: new Date(stopAt.getTime() - 600_000) });
        else if (stopAt) await page.clock.setFixedTime(stopAt);
        await page.goto(screen.url, { waitUntil: "load" });
        // A page that keeps polling never goes idle; five seconds is enough for the first data to land.
        await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
        if (screen.waitFor) await page.locator(screen.waitFor).first().waitFor({ state: "attached" });
        // With "clockRuns" an app draws in stages (it mounts, then its data lands, then its panels fade in): wait until
        // nothing has been added or removed for a while. With a fixed clock the first frame is the screen.
        if (clockRuns) await page.evaluate(() => new Promise((done) => {
          let quiet = setTimeout(done, 1_500);
          new MutationObserver(() => {
            clearTimeout(quiet);
            quiet = setTimeout(done, 1_500);
          }).observe(document.body, { childList: true, subtree: true });
          setTimeout(done, 20_000);
        }));
        await page.evaluate(async () => {
          await document.fonts.ready;
        });
        if (stopAt && clockRuns) {
          // Time jumps to "clock" and stops, frames included: a fade-in ends, and a glow driven by the frame timer holds still.
          await page.clock.pauseAt(stopAt);
        }
        // A screenshot taken while a picture is still loading or decoding differs from one run to the next.
        await page.evaluate(() => {
          const ready = (img) => {
            img.loading = "eager";
            const loaded = img.complete ? Promise.resolve() : new Promise((done) => img.addEventListener("load", done, { once: true }) || img.addEventListener("error", done, { once: true }));
            return loaded.then(() => img.decode()).catch(() => {});
          };
          return Promise.race([Promise.all([...document.images].map(ready)), new Promise((done) => setTimeout(done, 10_000))]);
        });
        if (plan.hide.length) await page.addStyleTag({ content: `${plan.hide.join(", ")} { visibility: hidden !important; }` });
        // The rules run after the screenshot, so they cannot change it, and also when it differs.
        let differs;
        if (shot) {
          differs = await expect(page)
            .toHaveScreenshot(title, { fullPage: plan.fullPage, animations: "disabled", maxDiffPixelRatio: plan.maxDiffPixelRatio })
            .then(() => null, (error) => error);
        }
        // The rules use timers of their own, so time runs again for them, with the date still at "clock".
        if (stopAt && clockRuns) {
          await page.clock.setFixedTime(stopAt);
          await page.clock.resume();
        }
        const issues = await inspect(page, { phone, story: Boolean(screen.story), tapTarget: plan.tapTarget, seen });
        writeFileSync(`${run}/rules/${id}.json`, JSON.stringify(issues));
        if (differs) throw differs;
      } finally {
        await context.close();
      }
    });
  }
}
