// @ts-check
// BASE_URL=<local devnet server with CHECKOUT_DB_FILE, or https://beta.kasor.app> [MINT=<a priced token>]
//   node scripts/check-token-rip-in-place.mjs
// One fresh demo wallet rips twice from the token page itself and lands on the Card's screen with the checkout.
// First rip: she leaves without choosing, opens the Card from Your Cards (no checkout in the address) and must find
// the same choices there; she keeps it, and the Card opened again still offers its Sell (for the token, with MINT)
// and no Keep, which sells it through the checkout. Second rip: Sell on the landing (the screen must reach the Card
// sold). With MINT a token CoinGecko prices, the Sell is the gold Sell for the token: devnet pays USDC, with no sheet
// and no word "simulated". Prints every signature.
// Each rip holds back the reads that tell the page its payment is confirmed: the rip's scene must not be on screen
// until they come through.

import assert from "node:assert/strict";
import { mintPath } from "../src/lib/routes.ts";
import {
  fundDemoWallet,
  phoneTab,
  press,
  requireBaseUrl,
  sleep,
  startChromium,
  TOKEN_SALE,
  USDC_SALE_WORDS,
} from "./cdp.mjs";
import { checkSoldReceipt } from "./check-sold-receipt.mjs";

const { origin, hostname } = new URL(requireBaseUrl(process.env.BASE_URL));
// It spends devnet funds: never the judges' site.
assert(["localhost", "127.0.0.1", "beta.kasor.app"].includes(hostname), `Not a test server: ${hostname}`);
/** @param {string} path */
const get = async (path) => {
  const response = await fetch(origin + path);
  assert(response.ok, `${path}: ${response.status}`);
  return response.json();
};
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const mint = process.env.MINT ?? USDC;
// A server rereads Pack stock now and then; until it has, a Pack is not offered.
let pack, symbol;
for (let n = 0; !pack && n < 40; n++) {
  const report = await get(`/api/tokens/${mint}/packs`);
  assert.equal(report.swapsLive, false);
  symbol = report.token.symbol;
  pack = report.packs
    .filter(/** @param {{price:number}} p */ (p) => p.price <= 50)
    .sort(
      /** @param {{price:number}} a
       * @param {{price:number}} b */ (a, b) => a.price - b.price,
    )[0];
  if (!pack) await sleep(5000);
}
assert(pack, "Need a devnet Pack up to $50 on sale");
const shelf = mintPath(mint, pack.code);
const chrome = await startChromium({ name: "token-rip-in-place" });
try {
  const tab = await phoneTab(chrome);
  // Where the page stood when Collector Crypt's payment was submitted: the approval happened on the shelf.
  // While window.holdConfirm is set, a purchase's own read (the one that reports its payment confirmed) waits.
  await tab.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `
      const request = window.fetch;
      window.fetch = async (...args) => {
        if (String(args[0]).endsWith("/submitTransaction"))
          // Kept in the tab, not the document: the landing may load the Card's screen as a new page.
          sessionStorage.setItem("submitted", JSON.stringify([
            ...JSON.parse(sessionStorage.getItem("submitted") ?? "[]"),
            location.pathname + location.search,
          ]));
        if (/\\/api\\/purchases\\/[^/?]+\\?/.test(String(args[0])) && window.holdConfirm) {
          window.heldReads = (window.heldReads ?? 0) + 1;
          while (window.holdConfirm) await new Promise((resolve) => setTimeout(resolve, 100));
        }
        const response = await request(...args);
        if (String(args[0]) === "/api/drip") window.dripped = response.status;
        return response;
      };`,
  });
  /** @param {string} expr */
  const wait = async (expr, ms = 120000) => {
    if (!(await tab.waitFor(`Boolean(${expr})`, ms)))
      throw new Error(`Waiting for ${expr}: ${(await tab.read()).text.slice(0, 650)}`);
  };
  const rip = 'document.querySelector("main button.rip")';
  /** @param {string} id */
  const read = async (id) => (await get(`/api/checkout/sessions/${id}`)).session;
  /** The server rereads Pack stock now and then; until it has, the Pack is not offered. */
  const onSale = async () => {
    for (let n = 0; n < 40; n++) {
      const { packs } = await get(`/api/tokens/${mint}/packs`);
      if (packs.some(/** @param {{code:string}} p */ (p) => p.code === pack.code)) return;
      await sleep(5000);
    }
    assert.fail(`${pack.code} is not on sale`);
  };
  /** Rips from the shelf; starter funds on their way or a stock reread are waited out and tried again. */
  const ripFromShelf = async () => {
    await onSale();
    await tab.send("Page.navigate", { url: origin + shelf });
    await wait(
      `${rip}?.innerText.includes("Rip · $${pack.price}") && document.querySelector("header")?.innerText.includes("…")`,
    );
    const paying = "document.querySelector('dialog[open][aria-label=\"Paying for your pack\"]')";
    /** The shelf's address while the payment waits on its confirmation; the landing clears the checkout from it. */
    let before;
    for (let n = 0; ; n++) {
      const submittedCount = `JSON.parse(sessionStorage.getItem("submitted") ?? "[]").length`;
      const sent = await tab.js(submittedCount);
      await tab.js("window.holdConfirm = true; window.heldReads = 0");
      await tab.js(`${rip}.click()`);
      await sleep(500);
      await wait(`${submittedCount} > ${sent} || document.querySelector("main .tk-problem[role=alert]")`);
      const refusal = await tab.js(`document.querySelector("main .tk-problem[role=alert]")?.innerText`);
      if (!refusal) {
        // Paid and sent, its confirmation held back: the payment wait is up and the scene is not, not even loading.
        await wait("window.heldReads > 0", 30000);
        await sleep(3000);
        assert.equal(
          await tab.js('Boolean(document.querySelector(".rip3d, .rip-page[inert]"))'),
          false,
          "the rip's scene opened before the payment was confirmed",
        );
        assert.match(await tab.js(`${paying}?.innerText ?? ""`), /Confirming your payment/);
        before = await tab.js("location.pathname + location.search");
        await tab.js("window.holdConfirm = false");
        await wait('document.querySelector(".rip3d")', 60000);
        console.log("PASS the rip's scene opened only after the payment's confirmation came through");
        break;
      }
      await tab.js("window.holdConfirm = false");
      assert.equal(
        await tab.js('Boolean(document.querySelector(".rip3d"))'),
        false,
        `the rip's scene opened for a refusal: ${refusal}`,
      );
      assert(n < 20, refusal);
      console.log("Refused, trying again:", refusal);
      await sleep(3000);
      if (!refusal.includes("enough USDC")) {
        await onSale();
        await tab.send("Page.reload");
        await wait(`${rip}?.innerText.includes("Rip · $")`);
      }
    }
    assert.equal(before.split("?")[0], mintPath(mint).split("?")[0]);
    const id = new URLSearchParams(before.split("?")[1]).get("session");
    assert(id);
    assert.match(id, /^[a-f0-9]{32}$/);
    await wait(`location.pathname.startsWith("/cards/")`, 180000);
    assert.equal(new URLSearchParams(await tab.js("location.search")).get("session"), id);
    const submitted = await tab.js(`JSON.parse(sessionStorage.getItem("submitted") ?? "[]")`);
    await tab.js(`sessionStorage.removeItem("submitted")`);
    const loaded = await tab.js(`performance.getEntriesByType("navigation")[0].name`);
    console.log(
      "Landed",
      loaded.includes("/cards/") ? "by a page load (the landing's fallback)" : "by the router",
    );
    assert(
      submitted?.length >= 1,
      `no payment submitted: ${JSON.stringify(await read(id))} ${(await tab.read()).text.slice(0, 500)}`,
    );
    for (const at of submitted) assert(at.startsWith(mintPath(mint)) && at.includes(`session=${id}`), at);
    // The checkout's choices, on the Card's own screen: the same Card the checkout revealed.
    const keep = `[...document.querySelectorAll(".owned-sale .btn")].find((b) => b.innerText.trim() === "Keep" && !b.disabled)`;
    await wait(`${tab.button("Skip")} || ${keep}`, 150000);
    await tab.js(`(${tab.button("Skip")})?.click()`);
    await wait(keep);
    await wait(tab.button(USDC_SALE_WORDS));
    const revealed = await read(id);
    assert.equal(await tab.js("location.pathname"), `/cards/${revealed.card.address}`);
    assert.equal(revealed.state, "revealed");
    assert.equal(revealed.pack.code, pack.code);
    console.log(
      "Ripped in place",
      pack.code,
      "session",
      id,
      "payment",
      revealed.pack.signature,
      "card",
      revealed.card.address,
    );
    return revealed;
  };

  await tab.send("Page.navigate", { url: origin + shelf });
  await wait(`${rip}?.innerText.includes("Rip · $${pack.price}")`);
  await tab.js(`${rip}.click()`);
  await fundDemoWallet(tab, wait);
  console.log("Connected a demo wallet from Rip without leaving", await tab.js("location.pathname"));

  const gold = `document.querySelector(".owned-sale .sale-row.primary")`;
  /** @param {string} label */
  const saleButton = (label) =>
    `[...document.querySelectorAll(".owned-sale .btn")].find((b) => b.innerText.trim().includes(${JSON.stringify(label)}) && !b.disabled)`;
  const keepButton = saleButton("Keep");
  /** The gold Sell for the token, enabled, naming its amount with the dollars beside it and no word for devnet's stand-in. */
  const goldTokenSale = async () => {
    await wait(TOKEN_SALE, 60000);
    const label = (await tab.js(`${gold}.innerText`)).replace(/\s+/g, " ");
    assert.match(label, /^Sell for [\d,.]+( \S+)? ?about \$[\d,.]+$/, label);
    assert.doesNotMatch(label, /simulated/i, label);
    return label;
  };
  /** @param {string} id */
  const soldOnChain = async (id) => {
    for (let n = 0; n < 60; n++) {
      const s = await read(id);
      if (s.state === "sold") return s;
      await sleep(3000);
    }
    assert.fail(`${id} never ended sold: ${JSON.stringify(await read(id))}`);
  };
  /** The sold Card: devnet's sale pays USDC, with no sheet over it and never the word "simulated". */
  const soldScreen = async () => {
    await wait(`document.querySelector("main.sold-page .sold-sale")`, 60000);
    await sleep(1500);
    assert.equal(
      await tab.js(`Boolean(document.querySelector("dialog[open]"))`),
      false,
      "a sheet over the sold Card",
    );
    assert.doesNotMatch(await tab.js("document.body.innerText"), /simulated/i);
  };

  // First rip: she leaves the landing without choosing, and finds the Card on Your Cards.
  const first = await ripFromShelf();
  const cardPath = `/cards/${first.card.address}`;
  await tab.send("Page.navigate", { url: `${origin}/cards` });
  const shelfLink = `document.querySelector('main a[href^="${cardPath}"]')`;
  await wait(shelfLink, 60000);
  const linked = await tab.js(`${shelfLink}.getAttribute("href")`);
  await tab.js(`${shelfLink}.click()`);
  await wait(`location.pathname === "${cardPath}"`);
  // An unfinished checkout's Continue carries its session; the Card must offer the same choices opened without it.
  console.log("The shelf linked", linked);
  await tab.send("Page.navigate", { url: `${origin}${cardPath}` });
  await wait(`location.pathname === "${cardPath}" && location.search === ""`);
  await wait(keepButton, 60000);
  await wait(saleButton(USDC_SALE_WORDS));
  if (mint !== USDC) console.log("Gold action from the shelf:", await goldTokenSale());
  else assert.equal(await tab.js(`${gold}?.innerText.startsWith("Sell for $")`), true);
  assert.equal(
    await tab.js(`document.querySelector(".owned-worth")`),
    null,
    "a worth stands in for the token sale",
  );
  console.log(
    `PASS from the shelf, with no checkout in the address: ${mint === USDC ? "Sell for USDC and Keep (no token: pass MINT for the three choices)" : "Sell for the token, Sell for USDC and Keep"}`,
    cardPath,
  );
  await tab.js(`(${keepButton}).click()`);
  await wait(`location.pathname === "/cards"`);
  const kept = await read(first.id);
  assert.equal(kept.state, "kept");
  console.log("PASS Keep from the shelf", "payment", kept.pack.signature, "card", kept.card.address);

  // The kept Card, typed and reloaded: its Sell stays, Keep is gone.
  await tab.send("Page.navigate", { url: origin + cardPath });
  await wait(saleButton(USDC_SALE_WORDS), 60000);
  await tab.send("Page.reload");
  await wait(saleButton(USDC_SALE_WORDS), 60000);
  assert.equal(await tab.js(`Boolean(${keepButton})`), false, "Keep offered on a kept Card");
  let keptSale;
  if (mint !== USDC) {
    console.log("Gold action on the kept Card:", await goldTokenSale());
    await tab.js(`${gold}.click()`);
    keptSale = await soldOnChain(first.id);
    await soldScreen();
    await checkSoldReceipt(tab, keptSale, symbol);
    console.log(
      "PASS the kept Card sold through its checkout",
      "sale",
      keptSale.sale.signature,
      "USDC",
      keptSale.sale.amount,
    );
  }

  // Second rip: Sell on the landing.
  // The kept Card's sale was submitted from the Card's screen: only the rip's own payment is counted below.
  await tab.js(`sessionStorage.removeItem("submitted")`);
  const second = await ripFromShelf();
  assert.notEqual(second.id, first.id);
  if (mint === USDC) await press(tab, USDC_SALE_WORDS, { wait });
  else {
    const label = await goldTokenSale();
    console.log("Gold action:", label);
    await tab.js(`${gold}.click()`);
  }
  const sold = await soldOnChain(second.id);
  await soldScreen();
  await checkSoldReceipt(tab, sold, symbol);
  console.log(
    "PASS Rip, Sell",
    "payment",
    sold.pack.signature,
    "sale",
    sold.sale.signature,
    "USDC",
    sold.sale.amount,
  );

  let paid;
  for (let n = 0; n < 45; n++) {
    paid = (await get(`/api/purchases?network=devnet&wallet=${kept.wallet}`)).purchases.filter(
      /** @param {{payment:string,card?:unknown}} p */ (p) => p.payment === "paid" || p.card,
    );
    if (paid.length === 2 && paid.every(/** @param {{card?:{final:boolean}}} p */ (p) => p.card?.final))
      break;
    await sleep(2000);
  }
  assert.deepEqual(
    paid.map(/** @param {{signature:string}} p */ (p) => p.signature).sort(),
    [kept.pack.signature, sold.pack.signature].sort(),
  );
  console.log("PASS two payments, two final deliveries, one wallet", kept.wallet);
} finally {
  chrome.stop();
}
