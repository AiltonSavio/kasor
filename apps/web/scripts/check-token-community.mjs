// A local devnet server with an isolated CHECKOUT_DB_FILE and CoinGecko configured.
// Creates a throwaway owner, publishes, tests clean visits and unpublishes. Set BUY_DEVNET=1 to buy and Keep one Pack.
import { approveFixture } from "./creator-fixture.mjs";
import assert from "node:assert/strict";
import sharp from "sharp";
import { createServer } from "node:http";
import { attachTab, openTab, startChromium, STORIES_SEEN, WITH_MOUSE } from "./cdp.mjs";

const base = process.env.BASE_URL ?? "http://127.0.0.1:3196";
assert.match(base, /^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
const mint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const buy = process.env.BUY_DEVNET === "1";
const usable = (p) => p.eligibility.state === "available" && p.price <= 50;
async function catalogue() {
  const url = base + "/api/tokens/" + mint + "/packs";
  const deadline = Date.now() + 30000;
  for (;;) {
    const response = await fetch(url);
    assert(response.ok, "Cannot load Packs: HTTP " + response.status);
    const data = await response.json();
    if (data.packs.some(usable) || Date.now() >= deadline) return data;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}
const catalogueResponse = await catalogue();
assert.equal(catalogueResponse.swapsLive, false);
const pack = catalogueResponse.packs.filter(usable).sort((a, b) => a.price - b.price)[0];
assert(pack, "Need a devnet Pack up to $50");
// PHONE_CDP connects to a Seeker with the dev server and SITE_PORT reverse-forwarded over USB.
const phone = process.env.PHONE_CDP;
const sitePort = Number(process.env.SITE_PORT ?? 0);
if (phone) {
  assert.match(phone, /^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
  assert(sitePort, "Forward SITE_PORT and the dev server port to the phone");
}
// Both phone journeys start in new tabs. Scope every app storage read and write to that tab.
// Seed only the owner's tab. The button must open without a connected wallet.
const isolatedTab = `if (location.origin === ${JSON.stringify(base)} && window === top) {
  Object.defineProperty(window, "localStorage", { value: window.sessionStorage });
  ${STORIES_SEEN}
}`;
const seed = JSON.stringify(Array.from(crypto.getRandomValues(new Uint8Array(32))));
const ownerSetupScript = `${isolatedTab}
if (location.origin === ${JSON.stringify(base)} && window === top && localStorage === sessionStorage) {
  sessionStorage.setItem("kasor:wallet", "demo");
  sessionStorage.setItem("kasor:demo-wallet", '${seed}');
}`;
const expectPage = async (t, expression, timeout = 45000) => {
  if (!(await t.waitFor("!!(" + expression + ")", timeout)))
    assert.fail(expression + " " + JSON.stringify(await t.read()).slice(-1800));
};

const creator = await startChromium({ name: "creator" });
const site = createServer();
let member, revoke;
try {
  revoke = await approveFixture(base, mint, Uint8Array.from(JSON.parse(seed)));
  const tab = await openTab(creator.cdpUrl, "about:blank");
  const { js, send, button } = tab;
  const click = async (label) => {
    await expectPage(tab, button(label));
    await js(button(label) + ".click()");
  };
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `${ownerSetupScript}
 Object.defineProperty(navigator,"clipboard",{value:{writeText:async text=>{window.copied=text}}});`,
  });
  await send("Page.navigate", { url: base + "/token-pack/preview" });
  await expectPage(tab, button("My Token Packs"));
  const viewResults = async () => {
    await js('document.querySelector(".creator-tools details").open=true');
    await click("View results");
  };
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
    `document.querySelectorAll(".creator-pack input")[${catalogueResponse.packs.findIndex((p) => p.code === pack.code)}].click()`,
  );
  await expectPage(tab, `document.querySelectorAll('.studio-preview [role="slider"]').length===2`);
  await click("Suggest destination");
  await click("Save draft");
  await expectPage(tab, 'document.body.innerText.includes("Draft saved")');
  if (phone) await checkOwnerOnPhone(phone);
  const reopen = async () => {
    await send("Page.reload", { ignoreCache: true });
    await expectPage(
      tab,
      'document.querySelector("input[name=mint]:enabled") && !document.querySelector(".studio-bar")',
    );
    await openDraft(tab, click);
  };
  // Only this catalogue response is simulated. The signed draft read still goes to the server.
  const reason = "This Pack has sold out since you saved the draft.";
  const unavailable = {
    ...catalogueResponse,
    packs: catalogueResponse.packs.map((p) =>
      p.code === pack.code ? { ...p, eligibility: { state: "unavailable", reason } } : p,
    ),
  };
  tab.on(({ method, params }) => {
    if (method === "Fetch.requestPaused")
      void send("Fetch.fulfillRequest", {
        requestId: params.requestId,
        responseCode: 200,
        responseHeaders: [{ name: "Content-Type", value: "application/json" }],
        body: Buffer.from(JSON.stringify(unavailable)).toString("base64"),
      });
  });
  await send("Fetch.enable", { patterns: [{ urlPattern: base + "/api/tokens/" + mint + "/packs" }] });
  await reopen();
  await expectPage(tab, `document.body.innerText.includes(${JSON.stringify(reason)})`);
  assert(
    await js('[...document.querySelectorAll("button")].some(b=>b.textContent==="Publish" && b.disabled)'),
  );
  await send("Fetch.disable");
  console.log("PASS unavailable Pack explained and publication blocked");
  await reopen();
  member = await startChromium({ name: "community", args: [WITH_MOUSE] });
  const sizes = [[360, 640], [390, 844], [1440, 900]];
  const memberTab = async (width, height) => {
    const reader = await openTab(member.cdpUrl, "about:blank");
    await reader.send("Emulation.setDeviceMetricsOverride", {
      width, height, mobile: width < 500, deviceScaleFactor: 1,
    });
    return reader;
  };
  const discovery = async (phase, customized) => {
    for (const [width, height] of sizes) {
      const reader = await memberTab(width, height);
      const previews = [];
      await reader.send("Network.enable");
      reader.on(({ method, params }) => {
        if (method === "Network.requestWillBeSent" && params.request.url === base + "/api/split/open")
          previews.push(params.request.url);
      });
      await reader.send("Page.navigate", { url: base + "/" });
      await expectPage(reader, 'document.body.innerText.includes("No trends to show") || document.body.innerText.includes("Trending on Solana")');
      assert.doesNotMatch((await reader.read()).text, /Predictions|Rip · \$/i);
      await reader.js(`{
        const data = new DataTransfer();
        data.setData("text/plain", "${mint}");
        document.querySelector("input[type=search]").dispatchEvent(
          new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true })
        );
      }`);
      await expectPage(reader, 'document.querySelector("main button.rip")');
      assert.equal(await reader.js("location.href"), base + "/?token=" + mint);
      // Rip runs on this page: it is a button, never a link to a second page.
      assert.equal(await reader.js('document.querySelector("a.rip")'), null);
      assert.equal(await reader.js('document.querySelector(".pack-title-link").search'), "?token=" + mint + "&pack=" + pack.code + "&details=1");
      const text = (await reader.read()).text;
      assert.match(text, /Rip · \$[0-9]/);
      assert.doesNotMatch(text, /Predictions|Borrow|Rip Again/i);
      assert.equal(text.includes("River Club"), customized);
      const split = `document.querySelector('a[href*="/split?"]')`;
      // Split has a separate eligibility request after the priced Rip is ready.
      if (customized) await expectPage(reader, split);
      else {
        // Give effects a chance to start. An automatic page must never even request a Split preview.
        await reader.js("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
        assert.equal(await reader.js("!!" + split), false);
        assert.deepEqual(previews, []);
      }
      const promoted = await reader.js(`[...document.links].map(a => new URL(a.href).searchParams.get("token")).filter(Boolean)`);
      assert(promoted.every((address) => address === mint), "unrelated mint link");
      assert(await reader.js("document.documentElement.scrollWidth <= innerWidth + 1"));
      await reader.close();
      console.log("PASS discovery", phase, width);
    }
  };
  if (process.env.CHECK_SPLIT === "1" && !buy) await discovery("automatic", false);
  await click("Publish");
  await click("Copy button");
  const html = await js("window.copied");
  assert.match(html, /source=button/);
  const href = await js('document.querySelector(".creator-tools a").href');
  console.log("Published", href);
  site.on("request", (req, res) => {
    if (req.url === "/no-script") res.setHeader("content-security-policy", "script-src 'none'");
    res.setHeader("content-type", "text/html");
    res.end(html);
  });
  await new Promise((resolve) => site.listen(sitePort, "127.0.0.1", resolve));
  const host = `http://127.0.0.1:${site.address().port}`;
  assert.equal(href, base + "/?token=" + mint);
  const current = async () => (await fetch(base + "/api/checkout/pages?mint=" + mint)).json();
  const published = await current();
  const legacy = base + "/token-pack/" + published.id + "?source=button";
  await checkLaunchers(host, href, member.cdpUrl, phone ?? creator.cdpUrl);
  for (const width of [360, 390, 1440]) {
    const t = await openTab(member.cdpUrl, "about:blank");
    await t.send("Emulation.setDeviceMetricsOverride", {
      width,
      height: width === 360 ? 640 : width === 390 ? 844 : 900,
      mobile: width < 500,
      deviceScaleFactor: 1,
    });
    await t.send("Page.addScriptToEvaluateOnNewDocument", { source: `${STORIES_SEEN}window.open=()=>null;` });
    if (width === 390)
      await t.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "reduce" }],
      });
    await t.send("Page.navigate", { url: width < 500 ? href + "&ref=riverclub" : host });
    if (width === 1440) {
      await expectPage(t, 'document.querySelector("a")');
      await t.js('document.querySelector("a").click()');
      await expectPage(t, 'location.search.includes("source=button")');
    }
    await expectPage(t, 'document.querySelector(".community-head") && document.querySelector("main button.rip")');
    assert.equal(
      await t.js(
        'document.querySelector(".tk-logo")?.getAttribute("src")===document.querySelector(".community-head img")?.src',
      ),
      false,
    );
    const storefront = (await t.read()).text;
    assert(await t.js("document.documentElement.scrollWidth<=innerWidth+1"), "storefront overflow");
    const image = await t.js("document.querySelector('meta[property=\"og:image\"]')?.content");
    // Without a wallet, Rip opens Connect over the storefront and stays on it.
    const storefrontAt = await t.js("location.pathname + location.search");
    await t.js('document.querySelector("main button.rip").click()');
    await expectPage(t, t.button("Try with a demo wallet"));
    assert.equal(await t.js("location.pathname + location.search"), storefrontAt);
    // Check the terms on a separate, directly linked checkout without leaving the storefront.
    const linked = await openTab(member.cdpUrl, "about:blank");
    await linked.send("Emulation.setDeviceMetricsOverride", {width, height: 844, mobile: width < 500, deviceScaleFactor: 1});
    await linked.send("Page.navigate", {url: base + "/tokens/" + mint + "/buy/" + pack.code + "?from=mint"});
    await expectPage(linked, 'document.querySelector(".tc-box details")');
    await linked.js('document.querySelector(".tc-box details").open=true');
    const terms = (await linked.read()).text;
    assert.ok(await linked.js("document.documentElement.scrollWidth<=innerWidth+1"), "checkout overflow");
    await linked.close();
    const text = storefront + (await t.read()).text + terms;
    for (const word of ["River Club", "Unofficial", mint, "hours on mainnet", "Connect wallet", "Estimated outcomes"])
      assert.ok(text.includes(word), word + " " + text);
    assert.ok(!/collector\s+crypt/i.test(text), "the vault is named on the page");
    assert.ok(await t.js("document.documentElement.scrollWidth<=innerWidth+1"), "horizontal overflow");

    assert.ok(image, "social image missing");
    assert.equal(new URL(image).origin, base);
    const response = await fetch(base + new URL(image).pathname);
    assert.equal(response.headers.get("content-type"), "image/png");
    const pixel = await sharp(Buffer.from(await response.arrayBuffer()))
      .extract({ left: 210, top: 315, width: 1, height: 1 })
      .raw()
      .toBuffer();
    assert.ok(pixel[0] > 240 && pixel[1] < 20 && pixel[2] > 240, "social preview omitted uploaded logo");
    console.log(width, "checkout, terms and social preview passed");
    if (width === 1440) {
      // A throttled visit is an incomplete test. Check all six visits before spending any devnet USDC.
      await viewResults();
      for (const [source, count] of [
        ["All sources", 6],
        ["Button", 4],
        ["Link", 2],
      ]) {
        await expectPage(
          tab,
          `[...document.querySelectorAll(".creator-tools section")].some(el=>el.querySelector("strong")?.textContent==="${source}" && el.querySelector("p")?.innerText.startsWith("${count} visits ·"))`,
        );
      }
      console.log("PASS two link visits and four button visits");
    }
    if (buy && width === 1440) {
      const reservations = [];
      await t.send("Network.enable");
      t.on(({ method, params }) => {
        if (method === "Network.requestWillBeSent" && params.request.url === base + "/api/cc/generatePack")
          reservations.push(JSON.parse(params.request.postData));
      });
      const press = async (label) => {
        await expectPage(t, t.button(label), 120000);
        await t.js("(" + t.button(label) + ").click()");
      };
      await t.js(`{
        const request = window.fetch;
        window.fetch = async (...args) => {
          const response = await request(...args);
          if (String(args[0]) === "/api/drip") window.dripped = response.status;
          return response;
        };
      }`);
      await press("Try with a demo wallet");
      await expectPage(t, "window.dripped === 200", 120000);
      console.log("Buying", pack.code, "from the embedded button");
      // The starter funds can land after the drip answers: a refusal for USDC is tried again.
      for (let n = 0; ; n++) {
        await press("Rip · $" + pack.price);
        // The scene opens once the payment is confirmed: reserving, the approval and devnet's confirmation come first.
        await expectPage(
          t,
          'document.querySelector(".rip-page[inert]") || document.querySelector("main .tk-problem")',
          180000,
        );
        const refusal = await t.js('document.querySelector("main .tk-problem")?.innerText');
        if (!refusal) break;
        assert(refusal.includes("enough USDC") && n < 20, refusal);
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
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
      assert.equal(reservations.length, 1);
      assert.equal(reservations[0].checkout, session);
      assert.equal(reservations[0].ref, "riverclub");
      await verifyPayment(kept, pack.price);
      console.log("PASS resumed and kept after unpublish");
    }
    await t.close();
  }
  if (buy) {
    await viewResults();
    await expectPage(
      tab,
      `[...document.querySelectorAll(".creator-tools section")].some(el=>el.innerText.includes("Button")&&el.innerText.includes("1 buying wallets · 1 delivered · 1 kept")&&el.innerText.includes("$${pack.price}"))`,
    );
  } else {
    let revision = published.revision;
    if (process.env.CHECK_SPLIT === "1") {
      // A separate minute for another round of signed edits and visits from this loopback address.
      await new Promise((resolve) => setTimeout(resolve, 61000));
      assert.deepEqual(published.draft.actions, { split: false, borrow: false, ripAgain: false });
      await js(`[...document.querySelectorAll("label")].find(el=>el.textContent.trim()==="Pack Split").click()`);
      await click("Publish changes");
      await expectPage(tab, 'document.body.innerText.includes("Published")');
      const enabled = await current();
      assert.equal(enabled.revision, ++revision);
      assert.deepEqual(enabled.draft.actions, { split: true, borrow: false, ripAgain: false });
      await discovery("Split only", true);
      for (const [width,height] of sizes) {
        const reader = await memberTab(width, height);
        await reader.send("Page.navigate",{url:href+"&source=button"});
        const link = `document.querySelector('a[href*="/split?"]')`;
        await expectPage(reader,link);
        assert.doesNotMatch((await reader.read()).text,/Borrow|Rip Again/i);
        await reader.js(link+".click()");
        await expectPage(reader,'document.querySelector(".split-question")');
        assert.doesNotMatch((await reader.read()).text,/Borrow|Rip Again/i);
        assert(await reader.js("document.documentElement.scrollWidth<=innerWidth+1"));
        await reader.js('document.querySelector(".back-arrow").click()');
        await expectPage(reader,'document.querySelector("main button.rip")');
        assert.equal(await reader.js("location.href"),href+"&pack="+pack.code+"&source=button");
        await reader.close();
        console.log("PASS Split only and return to same mint, Pack and source",width);
      }
    }
    for (const layout of ["Gallery", "Compare", "Showcase"]) {
      await js(
        `(()=>{const select=[...document.querySelectorAll("select")].find(el=>el.querySelector('option[value="Gallery"]'));select.value="${layout}";select.dispatchEvent(new Event("change",{bubbles:true}))})()`,
      );
      await expectPage(
        tab,
        `document.querySelectorAll('.studio-preview .community-choices[data-layout="${layout}"]').length===2`,
      );
      await click("Publish changes");
      await expectPage(tab, 'document.body.innerText.includes("Published")');
      const next = await current();
      assert.equal(next.revision, ++revision);
      assert.equal(next.draft.layout, layout);
      for (const [width, height] of [
        [360, 640],
        [390, 844],
        [1440, 900],
      ]) {
        const reader = await openTab(member.cdpUrl, "about:blank");
        await reader.send("Emulation.setDeviceMetricsOverride", {
          width,
          height,
          mobile: width < 500,
          deviceScaleFactor: 1,
        });
        await reader.send("Page.navigate", {
          url: width === 360 ? legacy : width === 390 ? base + "/tokens/" + mint : href,
        });
        await expectPage(
          reader,
          `document.querySelector('.community-choices[data-layout="${layout}"]') && document.querySelector("main button.rip")`,
        );
        assert.equal(await reader.js("location.href"), width === 360 ? href + "&source=button" : href);
        assert(
          await reader.js("document.documentElement.scrollWidth<=innerWidth+1"),
          layout + " overflow at " + width,
        );
        await expectPage(
          reader,
          `document.querySelector('meta[property="og:image"]')?.content.includes("v=${revision}")`,
        );
        await reader.close();
      }
      console.log("PASS", layout, "both previews, updated social revision and three widths");
    }
    await click("Unpublish");
    await expectPage(tab, 'document.body.innerText.includes("Page unpublished")');
  }
  assert.equal((await fetch(base + "/api/checkout/pages?mint=" + mint)).status, 404);
  if (process.env.CHECK_SPLIT === "1" && !buy) await discovery("reset", false);
  const fallback = await openTab(member.cdpUrl, legacy);
  await expectPage(fallback, 'document.querySelector("main button.rip") && !document.querySelector(".community-head")');
  assert.equal(await fallback.js("document.body.innerText.includes('River Club')"), false);
  await fallback.close();
  console.log("PASS private report and unpublish");
  await tab.close();
} finally {
  creator.stop();
  revoke?.();
  member?.stop();
  site.close();
}

async function openDraft(tab, press) {
  for (const label of ["My Token Packs", "River Club", "Edit page"]) await press(label);
  await expectPage(tab, 'document.querySelector("input[name=community]")?.value==="River Club"');
}

async function checkOwnerOnPhone(phone) {
  const device = await openTab(phone, "about:blank");
  try {
    await device.send("Page.addScriptToEvaluateOnNewDocument", { source: ownerSetupScript });
    await device.send("Page.navigate", { url: base + "/token-pack/preview" });
    await openDraft(device, async (label) => {
      await expectPage(device, device.button(label));
      await device.tap(device.button(label));
    });
    assert(await device.js("localStorage === sessionStorage"));
    assert.equal(await device.js(`(${device.button("Poster")}).getAttribute("aria-pressed")`), "true");
    await expectPage(device, 'document.querySelector(".creator-pack input:checked")');
    const picked = await device.js(
      `Array.from(document.querySelectorAll(".creator-pack input:checked"), el=>el.closest("label").innerText)`,
    );
    assert.equal(picked.length, 1);
    assert(picked[0].includes(pack.name) && picked[0].includes("$" + pack.price), picked[0]);
    await expectPage(device, device.button("Publish"));
    console.log("PASS phone recovered desktop owner's draft, Poster and", pack.code, pack.price);
  } finally {
    await device.close();
  }
}

async function checkLaunchers(host, href, desktop, mobileBrowser) {
  const destination = href + "&source=button";
  for (const mode of ["popup", "no-script", "mobile"]) {
    const mobile = mode === "mobile";
    const launcher = await openTab(mobile ? mobileBrowser : desktop, "about:blank");
    let popup;
    try {
      if (mobile) await launcher.send("Page.addScriptToEvaluateOnNewDocument", { source: isolatedTab });
      if (mobile && !phone) {
        await launcher.send("Emulation.setDeviceMetricsOverride", {
          width: 390,
          height: 844,
          mobile: true,
          deviceScaleFactor: 1,
        });
        await launcher.send("Emulation.setTouchEmulationEnabled", { enabled: true });
      }
      await launcher.send("Page.navigate", { url: host + (mode === "no-script" ? "/no-script" : "/") });
      const link = 'document.querySelector("a")';
      await expectPage(launcher, link);
      assert.equal(await launcher.js(link + ".href"), destination);
      assert.equal(await launcher.js('matchMedia("(pointer:fine)").matches'), !mobile);
      if (mobile) await launcher.tap(link);
      else {
        const { x, y } = await launcher.js(link + ".getBoundingClientRect().toJSON()");
        for (const type of ["mousePressed", "mouseReleased"]) {
          await launcher.send("Input.dispatchMouseEvent", {
            type,
            x: x + 4,
            y: y + 4,
            button: "left",
            clickCount: 1,
          });
        }
      }
      if (mode === "popup") {
        const deadline = Date.now() + 45000;
        while (Date.now() < deadline) {
          const tabs = await (await fetch(desktop + "/json")).json();
          if (tabs.some((t) => t.url === destination)) break;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        popup = await attachTab(desktop, destination);
        assert.equal(await launcher.js("location.origin"), host);
        assert.equal(await popup.js("window.opener"), null);
      }
      const target = popup ?? launcher;
      await expectPage(
        target,
        `location.href===${JSON.stringify(destination)} && document.querySelector(".community-head") && document.querySelector("main button.rip")`,
      );
      if (mobile)
        assert(await target.js("localStorage === sessionStorage && !localStorage.getItem('kasor:wallet')"));
      const text = (await target.read()).text;
      for (const term of ["Kasor", "Unofficial", "River Club", "Rip ·"]) assert(text.includes(term), term);
      assert(await target.js("document.documentElement.scrollWidth<=innerWidth+1"), "horizontal overflow");
      console.log("PASS", mode, await target.js("innerWidth"), "button before wallet connection");
    } finally {
      await popup?.close();
      await launcher.close();
    }
  }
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
