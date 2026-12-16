// BASE_URL=<Kasor> [DEMO_URL=<the standalone demo>] [LOOK=review] [SHOT_DIR=<folder>] node scripts/check-checkout-demo.mjs
// One deposit through the standalone demo at phone size: a demo wallet rips a $25 pack and sells it in one tap. With
// LOOK=review the demo's switches ask for a look (light colours, its logo as the Pack's mark, no ribbon, a review in
// place of the rip): the session must keep it, and the window must review the Card, grade first, before it can be sold.
import assert from "node:assert/strict";
import { join } from "node:path";
import { attachTab, startChromium, STORIES_SEEN } from "./cdp.mjs";

const LOOK = process.env.LOOK;
const SHOT_DIR = process.env.SHOT_DIR;
const SWITCHES = { colors: "light", packImage: "logo", cardBack: "plain", ribbon: "hide", reveal: "review" };
const demo = new URL(process.env.DEMO_URL ?? "http://localhost:5174/");
const kasor = new URL(process.env.BASE_URL);
for (const url of [demo, kasor]) assert(["localhost", "127.0.0.1"].includes(url.hostname));
const browser = await startChromium({ name: "checkout-demo" });
try {
  const tab = await attachTab(browser.cdpUrl, "about:blank");
  await tab.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await tab.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });
  if (LOOK === "review")
    await tab.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `if (location.origin === ${JSON.stringify(demo.origin)}) localStorage.setItem("demo-perps:look", ${JSON.stringify(JSON.stringify(SWITCHES))});`,
    });
  const press = async (label, ms = 60000) => {
    const button = tab.button(label);
    assert(await tab.waitFor(`Boolean(${button})`, ms), label);
    await tab.js(`(${button}).click()`);
  };
  await tab.send("Page.navigate", { url: demo.href });
  // The button is in the demo's HTML; its click does something only once the demo's module has run.
  assert(await tab.waitFor('document.readyState === "complete"', 60000), "the demo loads");
  const balanceShown = async () => {
    await tab.waitFor('/[0-9]/.test(document.querySelector("#balance,.demo-balance")?.textContent ?? "")', 30000);
    return Number((await tab.js('document.querySelector("#balance,.demo-balance").textContent')).replace(/[$,]/g, ""));
  };
  const before = await balanceShown();
  await press("Deposit with a pack");
  assert(await tab.waitFor(`location.origin === ${JSON.stringify(kasor.origin)} && document.querySelector(".checkout-foot")?.innerText.includes("devnet test money")`));
  const id = await tab.js('new URLSearchParams(location.search).get("session")');
  const read = async () => (await (await fetch(`${kasor.origin}/api/checkout/sessions/${id}`)).json()).session;
  const opened = await read();
  assert.equal(opened.app.depositToken, "So11111111111111111111111111111111111111112");
  if (LOOK === "review") {
    assert.deepEqual(opened.app.theme, { accent: "#5b3fd6", background: "#ffffff", text: "#15151d" });
    assert.equal(opened.look.reveal, "review");
    assert.equal(opened.look.ribbon, "hide");
    assert.match(opened.look.packImage, /^data:image\/png;base64,/);
    assert.equal(opened.look.cardBack, undefined);
    assert(
      await tab.waitFor(
        'getComputedStyle(document.querySelector(".checkout")).backgroundColor === "rgb(255, 255, 255)"',
        60000,
      ),
      "the window takes the look's colours",
    );
    assert(
      await tab.waitFor('[...document.querySelectorAll(".checkout-choice image")].some((i) => i.getAttribute("href")?.startsWith("data:image/png"))', 60000),
      "the Packs carry the look's image as their mark",
    );
    console.log("PASS the session keeps the look the demo's server opened it with");
  }
  await press("Connect a wallet");
  await press("Try with a demo wallet");
  await press("Rip · $25", 120000);
  if (LOOK === "review") {
    assert(await tab.waitFor(`Boolean(document.querySelector(".checkout-review"))`, 180000), "no review after the payment");
    assert.equal(await tab.js('Boolean(document.querySelector(".rip3d canvas"))'), false, "a review plays no rip");
    assert(
      await tab.waitFor('document.querySelector(".checkout-review-grade")?.getAttribute("aria-busy") === "false"', 30000),
      "the review shows the Card's grade",
    );
    await new Promise((resolve) => setTimeout(resolve, 600));
    const review = await tab.js('document.querySelector(".checkout-review").innerText');
    if (SHOT_DIR) await tab.shot(join(SHOT_DIR, "checkout-review.png"));
    console.log("PASS the window reviews the Card:", review.replaceAll("\n", " · "));
    assert(await tab.waitFor(`Boolean(${tab.button("Sell and deposit")}) && !(${tab.button("Sell and deposit")}).disabled`, 30000));
    const screen = await tab.js('document.querySelector(".checkout-body").innerText');
    assert.match(screen, /It sells for \$[0-9.,]+ right now/);
    if (SHOT_DIR) await tab.shot(join(SHOT_DIR, "checkout-card.png"));
    console.log("PASS the Card's screen before Sell:", screen.replaceAll("\n", " · "));
  } else {
    assert(await tab.waitFor(`Boolean(${tab.button("Skip")} || ${tab.button("Sell and deposit")})`, 180000));
    if (await tab.js(`Boolean(${tab.button("Skip")})`)) await press("Skip");
  }
  await press("Sell and deposit");
  assert(await tab.waitFor(`location.origin === ${JSON.stringify(demo.origin)} && /Deposited [0-9.,]+ SOL/.test(document.body.innerText)`, 150000), "One tap must return to the SOL demo");
  const sold = await read();
  assert.equal(sold.state, "sold");
  assert(sold.sale.signature && BigInt(sold.sale.amount) > 0n);
  assert.equal(sold.swap, undefined);
  assert.equal(sold.rehearsedSwap.rehearsed, true);
  const shown = await tab.js('document.body.innerText.match(/Deposited ([0-9.,]+) SOL/)[1]');
  const [whole, fraction = ""] = shown.replaceAll(",", "").split(".");
  assert.equal(BigInt(whole + fraction.padEnd(sold.rehearsedSwap.decimals, "0")), BigInt(sold.rehearsedSwap.amount));
  const balance = await balanceShown();
  assert.equal(Math.round((balance - before) * 100), Number(sold.sale.amount) / 1e4, "the balance grows by the sale");
  console.log("PASS one tap deposited", shown, "SOL", "sale", sold.sale.signature, "balance", balance);
} finally {
  browser.stop();
}
