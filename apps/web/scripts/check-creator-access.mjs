// Point the isolated local origin at the same initially absent fixture file.
import assert from "node:assert/strict";
import { openTab, STORIES_SEEN, startChromium } from "./cdp.mjs";
import { approveFixture } from "./creator-fixture.mjs";

const base = process.env.BASE_URL;
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);

const mint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const browsers = [];
async function visitor(width, height) {
  const browser = await startChromium({ name: "creator-access" });
  browsers.push(browser);
  const tab = await openTab(browser.cdpUrl, "about:blank");
  const seed = crypto.getRandomValues(new Uint8Array(32));

  await tab.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    mobile: width < 500,
    deviceScaleFactor: 1,
  });
  await tab.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `if(location.origin===${JSON.stringify(base)} && top===window){
    ${STORIES_SEEN}
    localStorage.setItem("kasor:wallet","demo");
    localStorage.setItem("kasor:demo-wallet",'${JSON.stringify([...seed])}');
  }`,
  });
  let checks = 0;
  tab.on(({ method, params }) => {
    if (
      method !== "Network.requestWillBeSent" ||
      params.request.url !== base + "/api/checkout/pages" ||
      !params.request.postData
    )
      return;
    const body = JSON.parse(params.request.postData);
    if (body.message && JSON.parse(body.payload).action === "verify") checks++;
  });
  await tab.send("Network.enable");
  await tab.send("Page.navigate", { url: base + "/token-pack/preview" });
  assert(await tab.waitFor('!!document.querySelector("[name=mint]")', 30000));
  return {
    seed,
    stop: browser.stop,
    async newSession() {
      await tab.js("sessionStorage.clear()");
      checks = 0;
      this.previous = 0;
      await this.reopen();
    },
    async reopen() {
      await tab.js(tab.button("Design page") + ".click()");
      assert(await tab.waitFor('!!document.querySelector(".studio-grid")', 30000));
      await tab.send("Page.reload");
      assert(await tab.waitFor('!!document.querySelector("[name=mint]")', 30000));
      assert.equal(await tab.js('document.body.innerText.includes("You can publish")'), false);
      console.log("PASS reload clears the selection");
    },
    async check(label) {
      await tab.js('document.querySelector("[name=mint]").focus()');
      await tab.send("Input.insertText", { text: mint });
      await tab.js("new Promise(resolve=>setTimeout(resolve,600))");
      assert.equal(checks, this.previous ?? 0);
      const paste = `(()=>{const clipboardData=new DataTransfer();clipboardData.setData("text/plain","https://solscan.io/token/${mint}");document.querySelector("[name=mint]").dispatchEvent(new ClipboardEvent("paste",{clipboardData,bubbles:true,cancelable:true}))})()`;
      await tab.js(paste);
      assert(
        await tab.waitFor(`document.body.innerText.includes(${JSON.stringify(label)})`, 60000),
        JSON.stringify(await tab.read()).slice(-500),
      );
      await tab.js(paste);
      assert(await tab.waitFor(`document.body.innerText.includes(${JSON.stringify(label)})`));
      assert.equal(checks, 1);
      this.previous = checks;
      assert(await tab.js("document.documentElement.scrollWidth <= innerWidth"));
      console.log("PASS", width, height, label);
    },
  };
}
try {
  for (const [width, height] of [
    [360, 640],
    [390, 844],
    [1440, 900],
  ]) {
    const ben = await visitor(width, height);
    const ana = await visitor(width, height);
    const revoke = await approveFixture(base, mint, ben.seed);
    try {
      await ben.check("You can publish");
      await ana.check("Preview only");
    } finally {
      revoke();
    }
    await ben.reopen();
    await ben.check("You can publish");
    await ben.newSession();
    await ben.check("Preview only");
    ana.stop();
    ben.stop();
  }
} finally {
  for (const browser of browsers) browser.stop();
}
