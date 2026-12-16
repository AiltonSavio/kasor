// @ts-check
// BASE_URL=<Kasor> [DEMO_URL=<the standalone demo>] [LOOK=review] [SHOT_DIR=<folder>] node scripts/check-checkout-demo.mjs
// One deposit through the standalone demo at phone size: a demo wallet rips a $25 pack and sells it with one approval. With
// LOOK=review the demo's switches ask for a look (light colours, its logo as the Pack's mark, no ribbon, a review in
// place of the rip): the session must keep it, and the window must review the Card, grade first, before it can be sold.
import assert from "node:assert/strict";
import { join } from "node:path";
import { phoneTab, press, requireBaseUrl, STORIES_SEEN, startChromium } from "./cdp.mjs";

const LOOK = process.env.LOOK;
const SHOT_DIR = process.env.SHOT_DIR;
const SWITCHES = { colors: "light", packImage: "logo", cardBack: "plain", ribbon: "hide", reveal: "review" };
// The page's words with each token logo read as its ticker: the hosted demo draws SOL as its logo.
const WORDS =
  '(() => { const page = document.body.cloneNode(true); for (const logo of page.querySelectorAll("img[alt]")) logo.replaceWith(logo.alt); return page.textContent; })()';
const demo = new URL(process.env.DEMO_URL ?? "http://localhost:5174/");
const kasor = new URL(requireBaseUrl(process.env.BASE_URL));
for (const url of [demo, kasor]) assert(["localhost", "127.0.0.1", "beta.kasor.app"].includes(url.hostname));
const lookSaved =
  LOOK === "review"
    ? `if (location.origin === ${JSON.stringify(demo.origin)}) localStorage.setItem("demo-perps:look", ${JSON.stringify(JSON.stringify(SWITCHES))});`
    : "";
const browser = await startChromium({ name: "checkout-demo" });
try {
  const tab = await phoneTab(browser, { attach: true, touch: true, source: `${STORIES_SEEN}${lookSaved}` });
  await tab.send("Page.navigate", { url: demo.href });
  // The button is in the demo's HTML; its click does something only once the demo's module has run.
  assert(await tab.waitFor('document.readyState === "complete"', 60000), "the demo loads");
  const balanceShown = async () => {
    await tab.waitFor(
      '/[0-9]/.test(document.querySelector("#balance,.demo-balance")?.textContent ?? "")',
      30000,
    );
    return Number(
      (await tab.js('document.querySelector("#balance,.demo-balance").textContent')).replace(/[$,]/g, ""),
    );
  };
  const before = await balanceShown();
  await press(tab, "Deposit with a pack");
  assert(
    await tab.waitFor(
      `location.origin === ${JSON.stringify(kasor.origin)} && document.querySelector(".checkout-foot")?.innerText.includes("devnet test money")`,
    ),
  );
  const id = await tab.js('new URLSearchParams(location.search).get("session")');
  const read = async () =>
    (await (await fetch(`${kasor.origin}/api/checkout/sessions/${id}`)).json()).session;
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
      await tab.waitFor(
        '[...document.querySelectorAll(".checkout-choice image")].some((i) => i.getAttribute("href")?.startsWith("data:image/png"))',
        60000,
      ),
      "the Packs carry the look's image as their mark",
    );
    console.log("PASS the session keeps the look the demo's server opened it with");
  }
  await press(tab, "Connect a wallet");
  await press(tab, "Try with a demo wallet");
  await press(tab, "Rip · $25", { ms: 120000 });
  if (LOOK === "review") {
    assert(
      await tab.waitFor(`Boolean(document.querySelector(".checkout-review"))`, 180000),
      "no review after the payment",
    );
    assert.equal(
      await tab.js('Boolean(document.querySelector(".rip3d canvas"))'),
      false,
      "a review plays no rip",
    );
    assert(
      await tab.waitFor(
        'document.querySelector(".checkout-review-grade")?.getAttribute("aria-busy") === "false"',
        30000,
      ),
      "the review shows the Card's grade",
    );
    await new Promise((resolve) => setTimeout(resolve, 600));
    const review = await tab.js('document.querySelector(".checkout-review").innerText');
    if (SHOT_DIR) await tab.shot(join(SHOT_DIR, "checkout-review.png"));
    console.log("PASS the window reviews the Card:", review.replaceAll("\n", " · "));
    assert(
      await tab.waitFor(
        `Boolean(${tab.button("Sell and deposit")}) && !(${tab.button("Sell and deposit")}).disabled`,
        30000,
      ),
    );
    const screen = await tab.js('document.querySelector(".checkout-body").innerText');
    assert.match(screen, /It sells for \$[0-9.,]+ right now/);
    if (SHOT_DIR) await tab.shot(join(SHOT_DIR, "checkout-card.png"));
    console.log("PASS the Card's screen before Sell:", screen.replaceAll("\n", " · "));
  } else {
    assert(await tab.waitFor(`Boolean(${tab.button("Skip")} || ${tab.button("Sell and deposit")})`, 180000));
    if (await tab.js(`Boolean(${tab.button("Skip")})`)) await press(tab, "Skip");
  }
  await press(tab, "Sell and deposit");
  await press(tab, "Approve sale");
  assert(
    await tab.waitFor(
      `location.origin === ${JSON.stringify(demo.origin)} && /Deposited [0-9.,]+ ?SOL/.test(${WORDS})`,
      150000,
    ),
    "One approval must return to the SOL demo",
  );
  const sold = await read();
  assert.equal(sold.state, "sold");
  assert(sold.sale.signature && BigInt(sold.sale.amount) > 0n);
  assert.equal(sold.swap, undefined);
  assert.equal(sold.rehearsedSwap.rehearsed, true);
  const shown = await tab.js(`${WORDS}.match(/Deposited ([0-9.,]+) ?SOL/)[1]`);
  const [whole, fraction = ""] = shown.replaceAll(",", "").split(".");
  // The page shows the amount to the digits the amount component keeps, cut and never rounded up.
  assert.equal(
    BigInt(whole + fraction),
    BigInt(sold.rehearsedSwap.amount) / 10n ** BigInt(sold.rehearsedSwap.decimals - fraction.length),
  );
  const balance = await balanceShown();
  assert.equal(
    Math.round((balance - before) * 100),
    Number(sold.sale.amount) / 1e4,
    "the balance grows by the sale",
  );
  console.log("PASS one approval deposited", shown, "SOL", "sale", sold.sale.signature, "balance", balance);
} finally {
  browser.stop();
}
