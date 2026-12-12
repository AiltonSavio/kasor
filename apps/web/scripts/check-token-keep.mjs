// BASE_URL=<local devnet server> node scripts/check-token-keep.mjs
// One fresh demo wallet. Lose the payment response, close, recover through Your Cards and explicitly Keep.
import assert from "node:assert/strict";
import { openTab, startChromium, STORIES_SEEN, sleep } from "./cdp.mjs";

const { origin, hostname } = new URL(process.env.BASE_URL);
assert(["localhost", "127.0.0.1"].includes(hostname));
const get = async (path) => {
  const response = await fetch(origin + path);
  assert(response.ok, `${path}: ${response.status}`);
  return response.json();
};
const mint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const report = await get(`/api/tokens/${mint}/packs`);
assert.equal(report.swapsLive, false);
const pack = report.packs.find((p) => p.eligibility.state === "available" && p.price <= 50);
assert(pack, "Need an eligible devnet Pack up to $50");
const path = `/tokens/${mint}/buy/${pack.code}`;
const chrome = await startChromium({ name: "token-keep" });
try {
  let tab;
  const visit = async (url) => {
    tab = await openTab(chrome.cdpUrl, "about:blank");
    await tab.send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });
    // Keep a development rebuild from navigating away during wallet approval.
    await tab.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `
      window.WebSocket = new Proxy(window.WebSocket, {
        construct(target, args) {
          const ws = Reflect.construct(target, args);
          if (String(args[0]).includes("/_next/hmr")) ws.addEventListener("message", e => {
            if (typeof e.data === "string" && /reloadPage|serverComponentChanges|turbopack-message/.test(e.data)) e.stopImmediatePropagation();
          });
          return ws;
        }
      });`,
    });
    await tab.send("Page.navigate", { url: origin + url });
  };
  const wait = async (expr) => {
    if (!(await tab.waitFor(`Boolean(${expr})`, 120000)))
      throw new Error(`Waiting for ${expr}: ${(await tab.read()).text.slice(0, 650)}`);
  };
  const press = async (text) => {
    await wait(tab.button(text));
    await tab.js(`(${tab.button(text)}).click()`);
  };
  await visit(path);
  await press("Connect wallet");
  await press("Try with a demo wallet");
  await wait(tab.button(`Rip · $${pack.price}`));
  const funds = () => tab.js("Number(document.querySelector('.tc-wallet')?.textContent.split(' ')[1])");
  const before = await funds();
  assert(before >= pack.price);
  console.log("Devnet", pack.code, "before", before);
  await tab.js(`(() => {
    const request = window.fetch;
    window.fetch = async (...args) => {
      const response = await request(...args);
      if (String(args[0]).endsWith("/submitTransaction") && response.ok) {
        window.accepted = true;
        return new Promise(() => {});
      }
      return response;
    };
  })()`);
  await press(`Rip · $${pack.price}`);
  await wait("window.accepted && location.search.includes('session=')");
  const id = await tab.js("new URLSearchParams(location.search).get('session')");
  const read = async () => (await get("/api/checkout/sessions/" + id)).session;
  const { wallet } = await read();
  await tab.close();
  console.log("Closed after submission", id);
  await visit("/cards");
  const link = `document.querySelector('a[href*="session=${id}"]')`;
  await wait(link);
  await tab.js(`${link}.click()`);
  await wait(tab.button("Keep the Card"));
  const revealed = await read();
  assert.equal(revealed.state, "revealed");
  assert.equal(revealed.pack.code, pack.code);
  assert.equal(revealed.pack.price, String(pack.price * 1_000_000));
  await wait("document.querySelector('.tc-price')?.textContent.includes('$')");
  console.log("Reveal", await tab.js("document.querySelector('main').innerText"));
  await tab.send("Page.reload", { ignoreCache: true });
  await wait(tab.button("Keep the Card"));
  assert.equal((await read()).state, "revealed");
  await press("Keep the Card");
  await wait("document.querySelector('main')?.innerText.includes('No sale was made')");
  const kept = await read();
  assert.equal(kept.state, "kept");
  assert.equal(kept.card.address, revealed.card.address);
  assert(!kept.sale && !kept.swap && !kept.salePending);
  assert.equal(
    await tab.js("document.querySelector('main a[href*=explorer]')?.href"),
    `https://explorer.solana.com/tx/${kept.pack.signature}?cluster=devnet`,
  );
  assert(!(await get("/api/checkout/sessions?wallet=" + wallet)).sessions.some((s) => s.id === id));
  await tab.close();
  await visit(path);
  await wait(
    "document.querySelector('.tc-wallet') && Number(document.querySelector('.tc-wallet').textContent.split(' ')[1]) === " +
      (before - pack.price),
  );
  let paid;
  for (let n = 0; n < 45; n++) {
    paid = (await get("/api/purchases?network=devnet&wallet=" + wallet)).purchases.filter(
      (p) => p.payment === "paid" || p.card,
    );
    if (paid.some((p) => p.card?.final)) break;
    await sleep(2000);
  }
  assert.equal(paid.length, 1);
  assert(paid[0].card.final);
  assert.equal(paid[0].card.address, kept.card.address);
  assert.equal(paid[0].signature, kept.pack.signature);
  console.log(
    "PASS one payment, one final delivery, no sale or swap",
    await funds(),
    kept.pack.signature,
    kept.card.address,
  );
} finally {
  chrome.stop();
}
