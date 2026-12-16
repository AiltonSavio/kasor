// @ts-check
import assert from "node:assert/strict";
import { openTab, press, STORIES_SEEN, startChromium } from "./cdp.mjs";

const browser = await startChromium({ name: "token-preview", args: ["--enable-unsafe-swiftshader"] });
try {
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ]) {
    const tab = await openTab(browser.cdpUrl, "about:blank");
    const { send, on, waitFor, js, close, button } = tab;
    /** @type {string[]} */
    const errors = [];
    on(({ method, params }) => {
      if (method === "Runtime.exceptionThrown") errors.push(params.exceptionDetails.text);
      if (method === "Network.requestWillBeSent" && params.request.url.includes("/api/"))
        errors.push(params.request.url);
    });
    await send("Network.enable");
    await send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });
    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      mobile: width < 500,
      deviceScaleFactor: 1,
    });
    if (width < 500)
      await send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "reduce" }],
      });
    await send("Page.navigate", {
      url: `${process.env.BASE_URL ?? "http://localhost:3111"}/dev/screens/studio-phone`,
    });
    /** @param {string} expr */
    const check = async (expr) => assert.ok(await waitFor(expr, 45000), expr);
    /** @param {string} label */
    const click = (label) => press(tab, label, { wait: (expression) => check(`!!(${expression})`) });
    const doc = 'document.querySelector(".studio-screen iframe")?.contentDocument';
    await check(`!!${doc}?.querySelector(".mint-store .tk-pack")`);
    await check(
      'document.querySelectorAll(".studio-screen iframe").length===1&&document.querySelector(".studio-screen iframe").contentWindow.innerWidth===390&&document.querySelector(".studio-screen iframe").contentWindow.innerHeight===844',
    );
    assert.ok(
      await js(
        '!!document.querySelector(".site-header")&&!!document.querySelector(".site-foot")&&!document.querySelector("input[type=file]")&&!/Change mint|nothing is paid|Poster|Foil|Classic/.test(document.body.innerText)',
      ),
    );
    if (width > 500) {
      const centered = async () =>
        check(
          '(()=>{const box=document.querySelector(".studio-display").getBoundingClientRect(),d=document.querySelector(".studio-device"),r=d.getBoundingClientRect(),base=parseFloat(getComputedStyle(d,"::after").height)||0;return Math.abs(r.top+r.bottom+base-box.top-box.bottom)<5&&document.querySelector(".site-foot").getBoundingClientRect().top>=box.bottom-1})()',
        );
      await centered();
      await click("Laptop");
      await centered();
      await check(
        '(()=>{const s=document.querySelector(".studio-screen"),r=s.getBoundingClientRect(),f=s.querySelector("iframe"),b=parseFloat(getComputedStyle(s.parentElement,"::after").height);return f.contentWindow.innerWidth===1440&&f.contentWindow.innerHeight===900&&Math.abs(r.width/r.height/1.6-1)<.02&&b/r.height>.03&&b/r.height<.05&&document.querySelectorAll(".studio-device").length===1})()',
      );
      await click("Phone");
    } else {
      await click("Edit page");
      await check(
        '(()=>{const row=document.querySelector(".studio-heading"),y=Array.from(row.children,c=>c.getBoundingClientRect()).map(b=>b.top+b.height/2);return Math.max(...y)-Math.min(...y)<3&&row.scrollWidth<=row.clientWidth&&!!document.querySelector(".studio-drawer .studio-switch")})()',
      );
    }
    await check(
      '!document.querySelector("[name=community],[name=intro],input[type=file]")&&!!document.querySelector("[name=Site]")&&!/Save draft|Preview only|DNS/.test(document.body.innerText)',
    );
    await check(
      `!${doc}.querySelector(".community-head,.community-choices")&&!/Unofficial community Pack|Pack Split|Borrow|Rip again/i.test(${doc}.body.innerText)`,
    );
    await check(
      '(()=>{const color=document.querySelector("[name=accent]").value;return /^#f[0-5]8[0-9a-f]2[0-9a-f]$/i.test(color)})()',
    );
    /** @param {string} text */
    const enterSite = async (text) => {
      await js('document.querySelector("[name=Site]").select()');
      await send("Input.insertText", { text });
    };
    await enterSite("http://example.com");
    await check('document.querySelector("#studio-inputs [role=alert]")?.textContent.includes("HTTPS")');
    await enterSite("https://example.com");
    await check(
      `${doc}.querySelector(".tk-name .token-links a")?.href==="https://example.com/"&&!document.querySelector("#studio-inputs [role=alert]")`,
    );
    for (const [name, text] of [
      ["X", "@nightmarket"],
      ["Telegram", "nightmarket"],
    ]) {
      await js(`document.querySelector("[name=${name}]").select()`);
      await send("Input.insertText", { text });
    }
    await check(`${doc}.querySelectorAll(".tk-name .token-links a svg").length===3`);
    await js('document.querySelectorAll(".studio-colours input[type=radio]")[1].click()');
    await check(
      `${doc}.querySelector(".mint-store").style.getPropertyValue("--token-accent").toLowerCase()==="#efaad1"`,
    );
    if (width < 500) await click("Done");
    assert.ok(await js("document.documentElement.scrollWidth<=innerWidth"));
    await check(`!!(${button("Try the rip")})`);
    await js(`(${button("Try the rip")}).focus()`);
    await click("Try the rip");
    await check(
      width < 500
        ? '!!document.querySelector("[data-motion=reduce]")'
        : 'document.body.innerText.includes("Swipe across")',
    );
    assert.ok(
      await js(
        '!/Destination mint|Unofficial community page|Sold by Kasor|%/.test(document.querySelector("dialog[open]").innerText)',
      ),
    );
    await check('document.querySelector(".studio-rip .card-page-slab .slab")?.naturalWidth>0');
    await check(
      '(()=>{const box=document.querySelector(".studio-rip .slab").getBoundingClientRect();return box.width>0 && box.height>0 && box.left>=0 && box.top>=0 && box.right<=innerWidth && box.bottom<=innerHeight})()',
    );
    if (width < 500) {
      await check(`!!(${button("Open")})`);
      await js(`(${button("Open")}).focus()`);
    } else {
      await js(`(() => {
        const stage = document.querySelector(".studio-rip .rip3d");
        window.samplePhases = [];
        new MutationObserver(() => window.samplePhases.push(stage.dataset.phase))
          .observe(stage, { attributes: true, attributeFilter: ["data-phase"] });
      })()`);
    }
    // The keyDown's text is what makes Chromium press a focused button, as a real Enter does.
    for (const type of ["keyDown", "keyUp"])
      await send("Input.dispatchKeyEvent", {
        type,
        key: "Enter",
        code: "Enter",
        windowsVirtualKeyCode: 13,
        ...(type === "keyDown" ? { text: "\r" } : {}),
      });
    await check(
      '!document.querySelector("dialog[open]") && !!document.querySelector(".studio-grid") && !/No Card was purchased|Sample Reveal ·|Try again/.test(document.body.innerText)',
    );
    await check(`document.activeElement===(${button("Try the rip")})`);
    if (width > 500) {
      const phases = await js("window.samplePhases");
      for (const phase of ["burst", "details", "flip"]) assert(phases.includes(phase), phases.join(", "));
    }
    assert.deepEqual(errors, []);
    console.log(width, "PASS device, live edit, unobstructed rip and no transactional requests");
    await close();
  }
} finally {
  browser.stop();
}
