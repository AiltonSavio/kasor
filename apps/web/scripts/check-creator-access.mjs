// Point the isolated local origin at the same initially absent fixture file.
import assert from "node:assert/strict";
import { approveFixture } from "./creator-fixture.mjs";
import { openTab, startChromium, STORIES_SEEN } from "./cdp.mjs";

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
  await tab.send("Page.navigate", { url: base + "/token-pack/preview" });
  assert(await tab.waitFor("!!" + tab.button("Show my pages"), 30000));
  await tab.js('document.querySelector("[name=mint]").focus()');
  await tab.send("Input.insertText", { text: mint });
  return {
    seed,
    stop: browser.stop,
    async reopen() {
      await tab.js(tab.button("Design page") + ".click()");
      assert(await tab.waitFor("!!" + tab.button("Change mint"), 10000));
      await tab.js(tab.button("Change mint") + ".click()");
      assert(await tab.waitFor("!!" + tab.button("Verify access"), 5000));
      assert.equal(await tab.js('document.body.innerText.includes("Access verified for this mint")'), false);
      console.log("PASS returning to the mint clears earlier verification");
    },
    async check(label) {
      const button = tab.button("Verify access");
      assert(await tab.waitFor("!!" + button, 5000), JSON.stringify(await tab.read()).slice(-500));
      await tab.js(button + ".click()");
      assert(
        await tab.waitFor(`document.body.innerText.includes(${JSON.stringify(label)})`, 60000),
        JSON.stringify(await tab.read()).slice(-500),
      );
      assert(await tab.js("document.documentElement.scrollWidth <= innerWidth"));
      console.log("PASS", width, height, label);
    },
  };
}
try {
  for (const [width, height] of [[360, 640], [390, 844], [1440, 900]]) {
    const ben = await visitor(width, height);
    const ana = await visitor(width, height);
    const revoke = await approveFixture(base, mint, ben.seed);
    try {
      await ben.check("Access verified for this mint");
      await ana.check("This wallet cannot manage");
    } finally {
      revoke();
    }
    await ben.reopen();
    await ben.check("Verification unavailable");
    ana.stop();
    ben.stop();
  }
} finally {
  for (const browser of browsers) browser.stop();
}
