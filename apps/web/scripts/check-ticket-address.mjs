// Exercise the Card and ticket through a devnet browser already connected with a throwaway wallet.
// CARD=<owned Card> CDP_URL=<browser> BASE_URL=<dev server> SHOT_DIR=<folder> node scripts/check-ticket-address.mjs
// WITH_BORROW=1 borrows and repays in both venues; predictions exercises just the real bet.
// Otherwise LOAN_CARD names a Card already backing a Loan.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openTab } from "./cdp.mjs";

const { BASE_URL: base, CARD: card, CDP_URL: cdp, SHOT_DIR: shots, LOAN_CARD: loanCard } = process.env;
const predictionsOnly = process.env.WITH_BORROW === "predictions";
const borrow = predictionsOnly || process.env.WITH_BORROW === "1";
if (!base || !card || !cdp || (!borrow && !loanCard))
  throw Error("Set BASE_URL, CARD, CDP_URL and WITH_BORROW=1, WITH_BORROW=predictions or LOAN_CARD.");
const cardUrl = new URL(`/cards/${card}`, base).href;
if (shots) mkdirSync(shots, { recursive: true });
const tab = await openTab(cdp, cardUrl);
const { js, send, button } = tab;
const wait = async (label, expression, timeout = 60000) => {
  if (!(await tab.waitFor(`Boolean(${expression})`, timeout)))
    throw Error(`${label}: ${JSON.stringify(await tab.read())}`);
};
const click = async (label) => {
  const el = button(label);
  await wait(label, el);
  await js(`(${el}).click()`);
};
const hasPath = (url) => `location.href === ${JSON.stringify(url)}`;
const viewport = (width, height) =>
  send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 500 });
async function capture(name) {
  if (!shots) return;
  // A resize moves the tab indicator on the next frame, then its slide settles.
  await js("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
  await js(
    "Promise.allSettled(document.getAnimations().filter(a => Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a => a.finished)).then(() => true)",
  );
  await tab.shot(join(shots, `${name}.png`));
}
async function guard(url) {
  await send("Page.navigate", { url: `${url}/trade` });
  await wait("Loan ticket redirects to its Card", hasPath(url));
  await wait("Card shows the Loan", button("Repay"));
  console.log("PASS Loan ticket redirects to the Card");
}
async function place(label, action) {
  await click(action);
  await wait("Borrow wait on Card", `(${hasPath(cardUrl)}) && document.querySelector(".card-wait")`);
  await wait(label, button("See your Card"), 180000);
  await capture(`${label}-result`);
  await click("See your Card");
  await wait("Loan is open on the Card", button("Repay"));
  if (label === "predictions") {
    const position = `document.querySelector('[aria-label="Prediction position"]')`;
    await wait("confirmed NO position on the Card", `(${position})?.textContent.includes("NO tokens") && (${position}).querySelector("a[href*='/tx/']")`);
    console.log("PASS position", await js(`(${position}).innerText`));
    await capture("prediction-position");
  }
  console.log(label, await js('Array.from(document.links, a => a.href).filter(h => h.includes("/tx/"))'));
  const before = await send("Page.getNavigationHistory");
  assert.ok(before.currentIndex > 0);
  const back = before.entries[before.currentIndex - 1];
  assert.ok(!new URL(back.url).pathname.endsWith("/trade"), `Back after ${label} would reopen the ticket`);
  await js("history.back()");
  await wait("Back leaves the result without a ticket", hasPath(back.url));
  await guard(cardUrl);
  await click("Repay with USDC");
  await wait(
    "repayment receipt",
    `document.querySelector("h1")?.textContent === "Card returned" && !!document.querySelector('[title="View the repayment on the explorer"]')`,
    90000,
  );
  console.log(
    "PASS",
    label,
    "repaid",
    await js('Array.from(document.links, a => a.href).filter(h => h.includes("/tx/"))'),
  );
  await send("Page.navigate", { url: cardUrl });
  await wait("Card returned", button("Borrow and trade"));
}

try {
  if (borrow) {
    const response = await fetch(new URL("/api/rpc", base), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getGenesisHash" }),
    });
    assert.equal(
      (await response.json()).result,
      "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
      "requires devnet",
    );
  }
  await viewport(1440, 900);
  await click("Borrow and trade");
  await click("Prediction");
  const row = 'document.querySelector(".predict-rows li:last-child button")';
  await wait("open prediction markets", row);
  await capture("markets-desktop");
  await js(`(${row}).click()`);
  await click("No");
  const selected = 'document.querySelector(".pm-markets [aria-pressed=true] .answer-label")?.textContent === "No"';
  await wait("chosen side", selected);
  const market = await js('new URLSearchParams(location.search).get("market")');
  assert.ok(market);
  const ticketUrl = await js("location.href");
  assert.equal(new URL(ticketUrl).pathname, `/cards/${card}/trade`);
  assert.deepEqual(Object.fromEntries(new URL(ticketUrl).searchParams), {
    tab: "predictions",
    market,
    side: "no",
  });
  await capture("ticket-desktop");
  await send("Page.reload");
  await wait("same ticket after reload", `(${hasPath(ticketUrl)}) && (${selected})`);
  await js("history.back()");
  await wait("Back shows Card", `(${hasPath(cardUrl)}) && !!(${button("Borrow and trade")})`);
  await js("history.forward()");
  await wait("Forward restores choice", `(${hasPath(ticketUrl)}) && (${selected})`);
  await js(`document.querySelector('[aria-label="Back to the Card"]').click()`);
  await wait(
    "ticket arrow returns to the Card",
    `(${hasPath(cardUrl)}) && !!(${button("Borrow and trade")})`,
  );
  await js("history.forward()");
  await wait("Forward after the ticket arrow", `(${hasPath(ticketUrl)}) && (${selected})`);
  await viewport(390, 844);
  await capture("ticket-phone");
  console.log("PASS Predictions market and NO survive reload, Back and Forward", ticketUrl);
  if (borrow) {
    await place("predictions", "Place bet");
    if (!predictionsOnly) {
      await click("Borrow and trade");
      await click("Short");
      await wait(
        "selected Short",
        'document.querySelector(\'fieldset[aria-label="Trade side"] [aria-pressed=true]\')?.textContent === "Short"',
      );
      await place("perps", "Open short");
    }
  } else {
    await guard(new URL(`/cards/${loanCard}`, base).href);
  }
} finally {
  await tab.close();
}
