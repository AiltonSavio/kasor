import assert from "node:assert/strict";
import { attachTab, startChromium, STORIES_SEEN } from "./cdp.mjs";

const demo = new URL(process.env.DEMO_URL ?? "http://localhost:5174/");
const kasor = new URL(process.env.BASE_URL);
for (const url of [demo, kasor]) assert(["localhost", "127.0.0.1"].includes(url.hostname));
const browser = await startChromium({ name: "checkout-demo" });
try {
  const tab = await attachTab(browser.cdpUrl, "about:blank");
  await tab.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await tab.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });
  const press = async (label, ms = 60000) => {
    const button = tab.button(label);
    assert(await tab.waitFor(`Boolean(${button})`, ms), label);
    await tab.js(`(${button}).click()`);
  };
  await tab.send("Page.navigate", { url: demo.href });
  await press("Deposit with a pack");
  assert(await tab.waitFor(`location.origin === ${JSON.stringify(kasor.origin)} && document.querySelector(".checkout-foot")?.innerText.includes("devnet test money")`));
  const id = await tab.js('new URLSearchParams(location.search).get("session")');
  const read = async () => (await (await fetch(`${kasor.origin}/api/checkout/sessions/${id}`)).json()).session;
  assert.equal((await read()).app.depositToken, "So11111111111111111111111111111111111111112");
  await press("Connect a wallet");
  await press("Try with a demo wallet");
  await press("Rip · $25", 120000);
  assert(await tab.waitFor(`Boolean(${tab.button("Skip")} || ${tab.button("Sell and deposit")})`, 180000));
  if (await tab.js(`Boolean(${tab.button("Skip")})`)) await press("Skip");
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
  const balance = await tab.js('document.querySelector("#balance,.demo-balance").textContent');
  assert.equal(balance, (1000 + Number(sold.sale.amount) / 1e6).toLocaleString("en-US", { style: "currency", currency: "USD" }));
  console.log("PASS one tap deposited", shown, "SOL", "sale", sold.sale.signature, "balance", balance);
} finally {
  browser.stop();
}
