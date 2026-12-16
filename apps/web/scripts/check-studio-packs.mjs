// @ts-check
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openTab, STORIES_SEEN, startChromium } from "./cdp.mjs";

const { packs } = JSON.parse(
  readFileSync(new URL("../test/fixtures/home/packs.json", import.meta.url), "utf8"),
);
const browser = await startChromium({ name: "studio-packs" });
try {
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
    [360, 640],
  ]) {
    const tab = await openTab(browser.cdpUrl, "about:blank");
    await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });
    await tab.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      mobile: width < 500,
      deviceScaleFactor: 1,
    });
    await tab.send("Page.navigate", {
      url: `${process.env.BASE_URL ?? "http://localhost:3111"}/dev/screens/studio-catalogue`,
    });
    assert(
      await tab.waitFor(
        `document.querySelectorAll('.studio-packs label').length===${packs.length} && document.querySelector('#studio-inputs').scrollTop>0 && document.querySelector('.studio-device iframe')?.contentDocument?.querySelector('.tk-pack') && document.fonts.status==="loaded"`,
        45000,
      ),
      "full catalogue",
    );
    const bulk = 'document.querySelector(".studio-offer-heading button")';
    assert(
      await tab.js(
        `(()=>{const b=${bulk},r=b.getBoundingClientRect();return r.width>=44 && r.height>=44 && b.textContent==="Select all" && !document.querySelector(".studio-packs input:disabled,.studio-packs [aria-description]") && !/unavailable|can.t be offered/i.test(document.querySelector("#studio-inputs").innerText)})()`,
      ),
    );
    await tab.js(`${bulk}.click()`);
    assert(
      await tab.waitFor(
        `${bulk}.textContent==="Clear" && document.querySelectorAll(".studio-packs :checked").length===${packs.length}`,
      ),
    );
    await tab.js(`${bulk}.click()`);
    assert(
      await tab.waitFor(
        `!document.querySelector(".studio-packs :checked") && document.querySelector(".creator-tools .primary:disabled") && document.body.innerText.includes("Choose a Pack to publish.")`,
      ),
    );
    await tab.js(`${bulk}.click()`);
    assert(await tab.waitFor(`${bulk}.textContent==="Clear"`));
    const measure = () => {
      const fields = document.querySelector("#studio-inputs");
      if (!fields) throw new Error("Missing studio inputs");
      const viewport = fields.getBoundingClientRect();
      const button = document.querySelector(".creator-tools button.primary");
      if (!button) throw new Error("Missing publish button");
      const publish = button.getBoundingClientRect();
      const labels = [...fields.querySelectorAll(".studio-packs label")];
      const errors = [];
      const panel = document.querySelector(".studio-panel");
      if (!panel) throw new Error("Missing studio panel");
      const frame = panel.getBoundingClientRect();
      for (const child of panel.children) {
        const r = child.getBoundingClientRect();
        if (
          !frame.height ||
          !frame.width ||
          r.left < frame.left - 1 ||
          r.right > frame.right + 1 ||
          r.top < frame.top - 1 ||
          r.bottom > frame.bottom + 1
        )
          errors.push(`outside panel ${child.id || child.className}`);
      }
      for (const field of fields.querySelectorAll("input:not([type])")) {
        if (field.getBoundingClientRect().height < 44)
          errors.push(`small field ${field.getAttribute("name")}`);
      }
      const boxes = labels.map((label) => label.getBoundingClientRect());
      for (const [i, label] of labels.entries()) {
        const box = boxes[i];
        const name = label.querySelector(".studio-pack-name");
        if (
          !box.height ||
          box.left < viewport.left - 1 ||
          box.right > viewport.right + 1 ||
          label.scrollWidth > label.clientWidth + 1 ||
          label.scrollHeight > label.clientHeight + 1
        )
          errors.push(`tile overflow ${i}`);
        if (
          !name ||
          getComputedStyle(name).textOverflow !== "ellipsis" ||
          getComputedStyle(name).whiteSpace !== "nowrap" ||
          getComputedStyle(name).overflow !== "hidden" ||
          name.scrollHeight > name.clientHeight + 1 ||
          !name.clientWidth
        )
          errors.push(`missing name truncation ${i}`);
        for (const child of label.children) {
          const r = child.getBoundingClientRect();
          if (
            r.left < box.left - 1 ||
            r.right > box.right + 1 ||
            r.top < box.top - 1 ||
            r.bottom > box.bottom + 1 ||
            (child !== name && child.scrollWidth > child.clientWidth + 1)
          )
            errors.push(`content outside tile ${i}`);
        }
        if (
          boxes
            .slice(0, i)
            .some((b) => b.left < box.right && box.left < b.right && b.top < box.bottom && box.top < b.bottom)
        )
          errors.push(`overlap ${i}`);
      }
      if (
        viewport.bottom > publish.top + 1 ||
        publish.bottom > innerHeight ||
        publish.top < 0 ||
        !publish.height
      )
        errors.push("Publish outside view");
      return {
        errors,
        top: publish.top,
        scroll: fields.scrollTop,
        last: boxes[boxes.length - 1].bottom <= viewport.bottom + 1,
      };
    };
    const before = await tab.js(`(${measure})()`);
    assert.deepEqual(before.errors, []);
    if (process.env.SHOT_DIR) await tab.shot(join(process.env.SHOT_DIR, `studio-catalogue-${width}.png`));
    await tab.js('document.querySelector("#studio-inputs").scrollTop = 100000');
    const after = await tab.js(`(${measure})()`);
    assert.deepEqual(after.errors, []);
    assert(
      after.scroll > before.scroll && after.last && before.top === after.top,
      "scroll to final Pack with Publish pinned",
    );
    console.log(width, "PASS", packs.length, "Pack tiles and pinned Publish");
    await tab.close();
  }
} finally {
  browser.stop();
}
