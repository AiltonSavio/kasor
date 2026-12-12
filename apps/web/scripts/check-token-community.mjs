// A local devnet server with an isolated CHECKOUT_DB_FILE and CoinGecko configured.
// Creates a throwaway owner, publishes, tests clean visits and unpublishes. Set BUY_DEVNET=1 to buy and Keep one Pack.
import assert from "node:assert/strict";
import sharp from "sharp";
import { createServer } from "node:http";
import { openTab, startChromium, STORIES_SEEN } from "./cdp.mjs";

const base = process.env.BASE_URL ?? "http://127.0.0.1:3196";
assert.match(base, /^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
const mint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const buy = process.env.BUY_DEVNET === "1";
const report = await (await fetch(base + "/api/tokens/" + mint + "/packs")).json();
assert.equal(report.swapsLive, false);
const pack = report.packs
  .filter((p) => p.eligibility.state === "available" && p.price <= 50)
  .sort((a, b) => a.price - b.price)[0];
assert(pack, "Need a devnet Pack up to $50");
const creator = await startChromium({ name: "creator" });
const site = createServer();
let member;
try {
  const tab = await openTab(creator.cdpUrl, "about:blank");
  const { js, send, button } = tab;
  const expectPage = async (t, expression, timeout = 45000) => {
    if (!(await t.waitFor("!!(" + expression + ")", timeout)))
      assert.fail(expression + " " + JSON.stringify(await t.read()).slice(-1800));
  };
  const click = async (label) => {
    await expectPage(tab, button(label));
    await js(button(label) + ".click()");
  };
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `${STORIES_SEEN}
 if(!localStorage.getItem("kasor:wallet")){
 localStorage.setItem("kasor:demo-wallet",JSON.stringify(Array.from(crypto.getRandomValues(new Uint8Array(32)))));
 localStorage.setItem("kasor:wallet","demo");}
 Object.defineProperty(navigator,"clipboard",{value:{writeText:async text=>{window.copied=text}}});`,
  });
  await send("Page.navigate", { url: base + "/token-pack/preview" });
  await expectPage(tab, button("My Token Packs"));
  const fill = async (name, text) => {
    await js(`document.querySelector('[name="${name}"]').select()`);
    await send("Input.insertText", { text });
  };
  await fill("mint", mint);
  await click("Preview Pack");
  await click("Edit page");
  await fill("community", "River Club");
  await fill("intro", "Welcome to the river");
  await click("Poster");
  // A distinctive logo makes it possible to check that the social image used the owner's artwork.
  await js(`(async()=>{
    const canvas=document.createElement("canvas");
    canvas.width=canvas.height=128;
    const ctx=canvas.getContext("2d");
    ctx.fillStyle="#ff00ff";
    ctx.fillRect(0,0,128,128);
    const png=await new Promise(resolve=>canvas.toBlob(resolve));
    const transfer=new DataTransfer();
    transfer.items.add(new File([png],"club.png",{type:"image/png"}));
    const upload=document.querySelector('input[type=file]');
    upload.files=transfer.files;
    upload.dispatchEvent(new Event("change",{bubbles:true}));
  })()`);
  await click("Choose Packs and publish");
  await expectPage(tab, 'document.querySelector(".creator-pack input:enabled:not(:checked)")');
  await js(`document.querySelectorAll(".creator-pack input:checked").forEach(el=>el.click())`);
  await js(
    `document.querySelectorAll(".creator-pack input")[${report.packs.findIndex((p) => p.code === pack.code)}].click()`,
  );
  await click("Suggest destination");
  await click("Save draft");
  await expectPage(tab, 'document.body.innerText.includes("Draft saved")');
  await send("Page.reload", { ignoreCache: true });
  await expectPage(
    tab,
    'document.querySelector("input[name=mint]:enabled") && !document.querySelector(".studio-bar")',
  );
  await click("My Token Packs");
  await click("River Club");
  await click("Edit page");
  await expectPage(tab, 'document.querySelector("input[name=community]").value==="River Club"');
  await click("Publish");
  await click("Copy button");
  const html = await js("window.copied");
  assert.match(html, /source=button/);
  const href = await js('document.querySelector(".creator-tools a").href');
  console.log("Published", href);
  site.on("request", (_req, res) => {
    res.setHeader("content-type", "text/html");
    res.end(html);
  });
  await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
  member = await startChromium({ name: "community" });
  for (const width of [390, 1440]) {
    const t = await openTab(member.cdpUrl, "about:blank");
    await t.send("Emulation.setDeviceMetricsOverride", {
      width,
      height: width === 390 ? 844 : 900,
      mobile: width === 390,
      deviceScaleFactor: 1,
    });
    await t.send("Page.addScriptToEvaluateOnNewDocument", { source: `${STORIES_SEEN}window.open=()=>null;` });
    if (width === 390)
      await t.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "reduce" }],
      });
    await t.send("Page.navigate", { url: width === 390 ? href : `http://127.0.0.1:${site.address().port}` });
    if (width === 1440) {
      await expectPage(t, 'document.querySelector("a")');
      await t.js('document.querySelector("a").click()');
      await expectPage(t, 'location.search.includes("source=button")');
    }
    await expectPage(
      t,
      'document.querySelector(".community-head")&&document.querySelector(".tc-box details")',
    );
    await t.js('document.querySelector(".tc-box details").open=true');
    const text = (await t.read()).text;
    for (const word of [
      "River Club",
      "Unofficial",
      mint,
      "Collector Crypt",
      "hours on mainnet",
      "Connect wallet",
      "Estimated outcomes",
    ])
      assert.ok(text.includes(word), word + " " + text);
    assert.ok(await t.js("document.documentElement.scrollWidth<=innerWidth+1"), "horizontal overflow");
    const image = await t.js("document.querySelector('meta[property=\"og:image\"]')?.content");
    assert.ok(image, "social image missing");
    const response = await fetch(base + new URL(image).pathname);
    assert.equal(response.headers.get("content-type"), "image/png");
    const pixel = await sharp(Buffer.from(await response.arrayBuffer()))
      .extract({ left: 210, top: 315, width: 1, height: 1 })
      .raw()
      .toBuffer();
    assert.ok(pixel[0] > 240 && pixel[1] < 20 && pixel[2] > 240, "social preview omitted uploaded logo");
    console.log(width, "checkout, terms and social preview passed");
    if (buy && width === 1440) {
      const press = async (label) => {
        await expectPage(t, t.button(label), 120000);
        await t.js("(" + t.button(label) + ").click()");
      };
      await press("Connect wallet");
      await press("Try with a demo wallet");
      await expectPage(
        t,
        "Number(document.querySelector('.tc-wallet')?.textContent.split(' ')[1]) >= " + pack.price,
        120000,
      );
      console.log("Buying", pack.code, "from the embedded button");
      await press("Rip · $" + pack.price);
      await expectPage(t, t.button("Skip") + " || " + t.button("Keep the Card"), 150000);
      await t.js("(" + t.button("Skip") + ")?.click()");
      await expectPage(t, t.button("Keep the Card"), 120000);
      const session = await t.js("new URLSearchParams(location.search).get('session')");
      assert.match(session, /^[a-f0-9]{32}$/);
      const read = async () =>
        (await (await fetch(base + "/api/checkout/sessions/" + session)).json()).session;
      const revealed = await read();
      assert.equal(revealed.state, "revealed");
      assert.equal(revealed.pack.code, pack.code);
      console.log("Paid", revealed.pack.signature);
      await click("Unpublish");
      await expectPage(tab, 'document.body.innerText.includes("Page unpublished")');
      await t.send("Page.reload", { ignoreCache: true });
      await press("Keep the Card");
      await expectPage(t, "document.querySelector('main')?.innerText.includes('No sale was made')");
      const kept = await read();
      assert.equal(kept.state, "kept");
      assert.equal(kept.card.address, revealed.card.address);
      assert.equal(kept.pack.signature, revealed.pack.signature);
      assert.equal(
        await t.js("document.querySelector('main a[href*=explorer]')?.href"),
        "https://explorer.solana.com/tx/" + kept.pack.signature + "?cluster=devnet",
      );
      await verifyPayment(kept, pack.price);
      console.log("PASS resumed and kept after unpublish");
    }
    await t.close();
  }
  await js('document.querySelector(".creator-tools details").open=true');
  await click("View results");
  await expectPage(tab, 'document.body.innerText.includes("2 visits")');
  if (buy) {
    await expectPage(
      tab,
      `[...document.querySelectorAll(".creator-tools section")].some(el=>el.innerText.includes("Button")&&el.innerText.includes("1 buying wallets · 1 delivered · 1 kept")&&el.innerText.includes("$${pack.price}"))`,
    );
  } else {
    await click("Unpublish");
    await expectPage(tab, 'document.body.innerText.includes("Page unpublished")');
  }
  assert.equal((await fetch(base + "/api/checkout/pages?id=" + href.split("/").at(-1))).status, 404);
  console.log("PASS private report and unpublish");
  await tab.close();
} finally {
  creator.stop();
  member?.stop();
  site.close();
}

// Read the finalized wallet delta independently of Kasor. Do not request another payment.
async function verifyPayment(session, price) {
  const response = await fetch("https://api.devnet.solana.com", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getTransaction",
      params: [session.pack.signature, { commitment: "finalized", maxSupportedTransactionVersion: 1 }],
    }),
  });
  const { result } = await response.json();
  assert(result, "Waiting for the devnet transaction to finalize");
  assert.equal(result.meta.err, null);
  const usdc = (balances) =>
    balances
      .filter((b) => b.owner === session.wallet && b.mint === "Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr")
      .reduce((sum, b) => sum + BigInt(b.uiTokenAmount.amount), 0n);
  const spent = usdc(result.meta.preTokenBalances) - usdc(result.meta.postTokenBalances);
  assert.equal(spent, BigInt(session.pack.price));
  assert.equal(spent, BigInt(Math.round(price * 1e6)));
  console.log(
    "Finalized",
    result.slot,
    result.meta.computeUnitsConsumed,
    "CU",
    spent,
    "USDC base units spent",
  );
}
