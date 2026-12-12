// Local Chromium, scripted checkout reads only. Never send a payment, sale or swap.
import assert from "node:assert/strict";
import { openTab, startChromium } from "./cdp.mjs";

const base = process.env.BASE_URL ?? "http://127.0.0.1:3198";
assert.match(base, /^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
const mint = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const id = "a".repeat(32);
const pack = {
  code: "pokemon_25",
  name: "Pokémon Meadow",
  price: 25,
  category: { id: "pokemon", label: "Pokémon", chip: "pokemon", order: 10 },
  tiers: [{ key: "common", odds: 1, from: 13, to: 50, stock: 10 }],
  buybackPct: 85,
};
const token = { mint, network: "mainnet", name: "Bonk", symbol: "BONK", decimals: 5 };
const purchase = {
  id,
  kind: "public",
  source: "direct",
  wallet: "6YydC5XUZ4iNwYUmQBZ8nZBUvxNkJ5hRHDLQ4LDoSXdA",
  destination: mint,
  packs: [pack.code],
  pack: { code: pack.code, price: "25000000", signature: "4".repeat(88) },
  card: { name: "Otter", address: "BBJfvkXYSKKP6ii6rJY2ScQ2qbLrehoAGS2tEHLZ5DPR", imageUrl: null },
};
const browser = await startChromium({ name: "mint-checkout" });
try {
  const tab = await openTab(browser.cdpUrl, "about:blank");
  const writes = [];
  let session;
  let stock;
  let eligibility;
  await tab.send("Fetch.enable", { patterns: [{ urlPattern: "*/api/*" }] });
  tab.on(({ method, params }) => {
    if (method !== "Fetch.requestPaused") return;
    const { requestId, request } = params;
    const { pathname } = new URL(request.url);
    if (request.method !== "GET" && pathname !== "/api/cc/buyback/available/bulk") writes.push(pathname);
    let body;
    if (pathname === "/api/cc/buyback/available/bulk")
      body = { results: [{ nftAddress: purchase.card.address, available: false }] };
    if (pathname === "/api/packs") body = { packs: [{ ...pack, tiers: [{ ...pack.tiers[0], stock }] }] };
    if (pathname === "/api/tokens/" + mint + "/packs")
      body = { token, checkedAt: Date.now(), swapsLive: false, packs: [{ ...pack, eligibility }] };
    if (pathname === "/api/checkout/sessions/" + id) body = { session };
    void tab.send("Fetch.fulfillRequest", {
      requestId,
      responseCode: body ? 200 : 404,
      responseHeaders: [{ name: "content-type", value: "application/json" }],
      body: Buffer.from(JSON.stringify(body ?? {})).toString("base64"),
    });
  });
  for (const [width, height] of [
    [360, 640],
    [390, 844],
    [1440, 900],
  ]) {
    await tab.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      mobile: width < 500,
      deviceScaleFactor: 1,
    });
    const visit = async (words, saved) => {
      session = saved;
      const url =
        base + "/tokens/" + mint + "/buy/" + pack.code + "?from=mint" + (saved ? "&session=" + id : "");
      await tab.send("Page.navigate", { url });
      if (!(await tab.waitFor("document.body.innerText.includes(" + JSON.stringify(words) + ")", 30000)))
        assert.fail(words + " " + (await tab.read()).text.slice(0, 500));
      assert.equal(await tab.js("document.documentElement.scrollWidth<=innerWidth"), true);
      assert.doesNotMatch((await tab.read()).text, /Pay with BONK|Sell for USDC|Rip ·/);
    };
    stock = 10;
    eligibility = { state: "available", reason: "" };
    await visit("Swaps are unavailable");
    await visit("Confirming your payment", { ...purchase, state: "opened", confirming: { code: pack.code } });
    eligibility = { state: "unavailable", reason: "Conversion quote expired." };
    await visit("Conversion quote expired.");
    stock = 0;
    await visit("sold out");
    await visit("Checking your sale", { ...purchase, state: "revealed", salePending: "5".repeat(88) });
    await visit("31.000001 USDC", {
      ...purchase,
      state: "sold",
      sale: { signature: "5".repeat(88), amount: "31000001" },
    });
    assert.equal(
      await tab.js('document.querySelector("a.tc-text").getAttribute("href")'),
      "/?token=" + mint + "&pack=" + pack.code,
    );
    await visit("No sale was made", { ...purchase, state: "kept" });
    console.log(
      "PASS",
      width,
      height,
      "disabled swaps, pending payment, changed quote, sold out, pending sale, USDC receipt, mint return and Keep",
    );
  }
  assert.deepEqual(writes, []);
  console.log("PASS no API writes, simulated reads only");
} finally {
  browser.stop();
}
