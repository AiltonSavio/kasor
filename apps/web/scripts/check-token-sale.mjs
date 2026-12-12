// BASE_URL=<local devnet checkout> node scripts/check-token-sale.mjs
// Uses a fresh demo wallet. Buy one Pack, lose the sale response and recover by signature after a reload.
import assert from "node:assert/strict";
import { attachTab, startChromium, STORIES_SEEN } from "./cdp.mjs";

const origin = new URL(process.env.BASE_URL).origin;
const mint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const report = await (await fetch(`${origin}/api/tokens/${mint}/packs`)).json();
assert.equal(report.swapsLive, false);
const pack = report.packs
  .filter((p) => p.eligibility.state === "available" && p.price <= 50)
  .sort((a, b) => a.price - b.price)[0];
assert(pack, "No eligible devnet Pack up to $50");
const chromium = await startChromium({ name: "token-sale" });
try {
  const tab = await attachTab(chromium.cdpUrl, "about:blank");
  await tab.send("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });
  await tab.send("Page.navigate", { url: `${origin}/tokens/${mint}/buy/${pack.code}` });
  const wait = async (expr, ms = 60000) => {
    if (!(await tab.waitFor(`Boolean(${expr})`, ms)))
      throw new Error(`Waiting for ${expr}: ${(await tab.read()).text.slice(0, 600)}`);
  };
  const press = async (text) => {
    await wait(tab.button(text));
    await tab.js(`(${tab.button(text)}).click()`);
  };
  await press("Connect wallet");
  await press("Try with a demo wallet");
  await wait("Number(document.querySelector('.tc-wallet')?.textContent.split(' ')[1]) >= " + pack.price);
  console.log("Funded devnet demo wallet, buying", pack.code);
  await press(`Rip · $${pack.price}`);
  await wait(`${tab.button("Skip")} || ${tab.button("Sell for USDC")}`, 120000);
  await tab.js(`(${tab.button("Skip")})?.click()`);
  await wait(tab.button("Sell for USDC"), 90000);
  console.log("Reveal", await tab.js("document.querySelector('main').innerText"));
  await tab.js(`{
    const request = window.fetch;
    window.fetch = async (...args) => {
      const response = await request(...args);
      if (String(args[0]).endsWith("/submitTransaction")) {
        window.saleSent = response.ok;
        return new Promise(() => {});
      }
      return response;
    };
  }`);
  await press("Sell for USDC");
  await wait("window.saleSent");
  const pending = await tab.js("document.querySelector('main a[href*=explorer]')?.href");
  assert.match(pending, /cluster=devnet/);
  console.log("Pending sale", pending);
  await tab.send("Page.reload", { ignoreCache: true });
  await wait(
    "document.querySelector('main')?.innerText.includes('in your wallet') && document.querySelectorAll('main a[href*=explorer]').length === 2",
    120000,
  );
  const [payment, sale] = await tab.js(
    "[...document.querySelectorAll('main a[href*=explorer]')].map(a=>a.href)",
  );
  assert.equal(sale, pending);
  assert.match(payment, /cluster=devnet/);
  const receipt = await tab.js("document.querySelector('main').innerText");
  console.log(receipt, payment, sale);
  await verifyReceipt(payment, sale, pack.price, receipt);
} finally {
  chromium.stop();
}

// Compare against the finalized transaction balances independently of the checkout server.
async function verifyReceipt(payment, sale, price, receipt) {
  async function deltas(link) {
    const signature = new URL(link).pathname.split("/").at(-1);
    const response = await fetch("https://api.devnet.solana.com", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getTransaction",
        params: [signature, { commitment: "finalized", maxSupportedTransactionVersion: 1 }],
      }),
    });
    const { result } = await response.json();
    assert(result, `No finalized transaction for ${link}`);
    assert.equal(result.meta.err, null);
    const changes = new Map();
    for (const [balances, sign] of [
      [result.meta.preTokenBalances, -1n],
      [result.meta.postTokenBalances, 1n],
    ]) {
      for (const b of balances) {
        if (b.mint === "Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr") {
          changes.set(b.owner, (changes.get(b.owner) ?? 0n) + sign * BigInt(b.uiTokenAmount.amount));
        }
      }
    }
    return changes;
  }
  const paid = await deltas(payment);
  const buyers = [...paid.keys()].filter((owner) => paid.get(owner) === -BigInt(Math.round(price * 1e6)));
  assert.equal(buyers.length, 1);
  const received = (await deltas(sale)).get(buyers[0]);
  assert(received > 0n);
  const amount = receipt.match(/([\d,]+)(?:\.(\d{1,6}))? USDC\s+in your wallet/);
  assert(amount);
  assert.equal(BigInt(amount[1].replaceAll(",", "") + (amount[2] ?? "").padEnd(6, "0")), received);
  console.log("Verified payment and sale for the same wallet", received, "USDC base units received");
}
