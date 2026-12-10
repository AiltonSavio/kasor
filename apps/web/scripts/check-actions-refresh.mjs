// BASE_URL=https://devnet.kasor.app node scripts/check-actions-refresh.mjs
// One throwaway demo wallet rips a $25 pack, borrows, repays and sells the Card, all in one page load. After each
// action the balance shown must equal the wallet's balance on chain, and Your Cards must list the Card as it now
// stands, without the page reloading. JSON lines; exit 1 on any failure.
import assert from "node:assert/strict";
import { BORROW_BUTTON, openTab, sleep, startChromium, STORIES_SEEN } from "./cdp.mjs";

const origin = new URL(process.env.BASE_URL).origin;
const DEVNET_USDC = "Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr";

async function chainUsdc(owner) {
  const answer = await fetch(origin + "/api/rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getTokenAccountsByOwner",
      params: [owner, { mint: DEVNET_USDC }, { encoding: "jsonParsed", commitment: "confirmed" }],
    }),
  });
  const { result } = await answer.json();
  return result.value.reduce((sum, a) => sum + BigInt(a.account.data.parsed.info.tokenAmount.amount), 0n);
}

const browser = await startChromium({ name: "check-actions-refresh" });
const tab = await openTab(browser.cdpUrl, "about:blank");
const press = async (label, ms = 60000) => {
  const control = tab.button(label);
  assert(await tab.waitFor(`Boolean(${control})`, ms), `Missing ${label} at ${await tab.js("location.pathname")}`);
  await tab.js(`(${control}).click()`);
};
const receipt = async (what) => {
  const link = `document.querySelector('a[title="View the ${what} on the explorer"]')`;
  return (await tab.waitFor(`Boolean(${link})`, 30000)) ? tab.js(`${link}.href`) : undefined;
};
const openMenu = (item) =>
  tab.js(`(async () => {
    document.querySelector(".account-menu > button").click();
    for (let i = 0; i < 50 && !document.querySelector('[role="menu"]'); i++) await new Promise(r => setTimeout(r, 50));
    [...document.querySelectorAll('[role="menuitem"]')].find(m => m.textContent.trim() === ${JSON.stringify(item)}).click();
    return true;
  })()`);
const escape = async () => {
  for (const type of ["keyDown", "keyUp"])
    await tab.send("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
};

let documentStart, player, card;
const results = [];
let failed = false;

/** "274.94" as 27494n: the screen shows whole cents, rounded down (`formatUsdc`). */
const cents = (shown) => {
  const dollars = Number(shown);
  return shown && Number.isFinite(dollars) ? BigInt(Math.round(dollars * 100)) : undefined;
};

/** The balance shown in Balance and funds, against the chain's in whole cents, read until they agree or 20 s pass. */
async function balanceAgrees() {
  await openMenu("Balance and funds");
  const end = Date.now() + 20000;
  let shown, onChain;
  while (Date.now() < end) {
    shown = await tab.js(
      `document.querySelector(".account-balance .stat-value")?.textContent.replace(/[^0-9.]/g, "") ?? ""`,
    );
    onChain = await chainUsdc(player);
    if (cents(shown) === onChain / 10_000n) break;
    await sleep(500);
  }
  await escape();
  return { shown, onChain: String(onChain), agrees: cents(shown) === onChain / 10_000n };
}

/** Your Cards, opened from the account menu, then left with Back. */
async function cardsShow(expect) {
  await openMenu("Your Cards");
  const held = `!!document.querySelector('a.yours-row[href="${card}"]')`;
  const sold = `!!document.querySelector('li.yours-sold a[href="${card}"]')`;
  const want = expect === "held" ? `${held} && !${sold}` : `${sold} && !${held}`;
  const ok = await tab.waitFor(`location.pathname === "/cards" && ${want}`, 30000);
  const seen = await tab.js(`({ held: ${held}, sold: ${sold} })`);
  return { expect, ...seen, ok };
}

async function step(name, action, expect) {
  const at = Date.now();
  let row;
  try {
    const signature = await action();
    const balance = await balanceAgrees();
    const cards = await cardsShow(expect);
    const sameDocument = (await tab.js("performance.timeOrigin")) === documentStart;
    const ok = balance.agrees && cards.ok && sameDocument;
    row = { step: name, ok, signature, balance, cards, sameDocument, ms: Date.now() - at };
  } catch (error) {
    row = { step: name, ok: false, error: String(error) };
  }
  console.log(JSON.stringify(row));
  results.push(row);
  if (!row.ok) failed = true;
  return row.ok;
}

try {
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });
  await tab.send("Page.navigate", { url: origin + "/?c=onepiece" });
  await press("Connect wallet");
  await press("Try with a demo wallet");
  assert(
    await tab.waitFor(
      "!!document.querySelector('.account-menu') && performance.getEntriesByType('resource').some(r=>new URL(r.name).pathname==='/api/drip' && r.responseStatus===200)",
      60000,
    ),
    "Starter drip did not fund the wallet",
  );
  documentStart = await tab.js("performance.timeOrigin");
  player = await tab.js(`localStorage.getItem("kasor:wallet-address")`);
  assert(player, "No wallet address remembered");
  console.log(JSON.stringify({ player }));

  const ripped = await step(
    "rip",
    async () => {
      await press("Rip · $25");
      assert(await tab.waitFor("location.pathname.startsWith('/cards/')", 90000), "Pack purchase failed");
      card = await tab.js("location.pathname");
      if (await tab.js("!!document.querySelector('.rip3d')")) await press("Skip");
      return receipt("purchase");
    },
    "held",
  );
  // Each later step starts on the Card's screen, reached from Your Cards.
  const toCard = async () => {
    if ((await tab.js("location.pathname")) !== "/cards") await openMenu("Your Cards");
    await tab.waitFor(`!!document.querySelector('a.yours-row[href="${card}"]')`, 30000);
    await tab.js(`document.querySelector('a.yours-row[href="${card}"]').click()`);
    assert(await tab.waitFor(`location.pathname === "${card}"`, 30000), "Card screen did not open");
  };
  const borrowed =
    ripped &&
    (await step(
      "borrow",
      async () => {
        await toCard();
        await press(BORROW_BUTTON);
        await press("Open long");
        await press("See your Card", 120000);
        return receipt("borrow");
      },
      "held",
    ));
  const repaid =
    borrowed &&
    (await step(
      "repay",
      async () => {
        await toCard();
        await press("Repay (");
        assert(
          await tab.waitFor(
            "[...document.querySelectorAll('h1,h2')].some(el => el.innerText === 'Card returned')",
            90000,
          ),
          "Repayment did not finish",
        );
        return receipt("repayment");
      },
      "held",
    ));
  if (repaid)
    await step(
      "sale",
      async () => {
        await toCard();
        await press("Sell for");
        return receipt("sale");
      },
      "sold",
    );
} catch (error) {
  console.log(JSON.stringify({ ok: false, error: String(error) }));
  failed = true;
} finally {
  browser.stop();
}
console.log(JSON.stringify({ passed: results.filter((r) => r.ok).length, of: 4, failed }));
if (failed || results.length < 4) process.exitCode = 1;
