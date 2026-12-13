import assert from "node:assert/strict";
import { openTab, startChromium } from "./cdp.mjs";

const mint = "So11111111111111111111111111111111111111112";
const pack = {
  code: "pokemon_25",
  name: "Pokémon Meadow",
  category: { id: "pokemon", label: "Pokémon" },
  price: 25,
  isPublic: true,
  tiers: [
    { key: "common", odds: 0.75, stock: 10 },
    { key: "rare", odds: 0.25, stock: 5 },
  ],
};
const browser = await startChromium({ name: "token-preview", args: ["--enable-unsafe-swiftshader"] });
try {
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ]) {
    const { send, on, waitFor, js, close, read, button } = await openTab(browser.cdpUrl, "about:blank");
    const unexpected = [];
    const logo = await js(`(()=>{
      const canvas=document.createElement("canvas");
      const ctx=canvas.getContext("2d");
      ctx.fillStyle="#00ff00";
      ctx.fillRect(0,0,300,150);
      ctx.fillStyle="#ffffff";
      ctx.fillRect(110,35,80,80);
      return canvas.toDataURL();
    })()`);
    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      mobile: width < 500,
      deviceScaleFactor: 1,
    });
    if (width < 500)
      await send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: "reduce" }],
      });
    const cancelled = new Set();
    const replies = [];
    await send("Network.enable");
    await send("Fetch.enable", { patterns: [{ urlPattern: "*/api/*" }] });
    on(({ method, params }) => {
      if (method === "Runtime.exceptionThrown") unexpected.push(params.exceptionDetails.text);
      if (method === "Network.loadingFailed" && params.canceled) cancelled.add(params.requestId);
      if (method !== "Fetch.requestPaused") return;
      const { requestId, request } = params;
      const url = new URL(request.url);
      let body;
      if (request.method === "GET" && url.pathname === "/api/packs") body = { packs: [pack] };
      else if (
        request.method === "GET" &&
        url.pathname === "/api/tokens/appearance" &&
        url.searchParams.get("mint") === mint
      )
        body = { name: "Moon Club", symbol: "MOON", image: width < 500 ? "/missing-logo.png" : logo };
      else if (
        request.method === "GET" &&
        url.pathname === "/api/tokens/appearance" &&
        url.searchParams.get("mint") === "11111111111111111111111111111111"
      )
        body = {};
      else unexpected.push(request.method + " " + url.pathname);
      replies.push(
        send("Fetch.fulfillRequest", {
          requestId,
          responseCode: body ? 200 : 403,
          body: Buffer.from(JSON.stringify(body ?? {})).toString("base64"),
        }).catch((error) => ({ error, networkId: params.networkId })),
      );
    });
    await send("Page.navigate", {
      url: (process.env.BASE_URL ?? "http://localhost:3111") + "/token-pack/preview",
    });
    async function expectPage(expression) {
      if (!(await waitFor(expression, 45000)))
        assert.fail(expression + " " + JSON.stringify(await read()).slice(0, 1500));
    }
    await expectPage('!!document.querySelector("input[name=mint]:enabled")');
    const fill = async (name, text) => {
      await js(`document.querySelector('[name="${name}"]').select()`);
      await send("Input.insertText", { text });
    };
    const enter = async () => {
      for (const type of ["keyDown", "keyUp"])
        await send("Input.dispatchKeyEvent", {
          type,
          key: "Enter",
          code: "Enter",
          windowsVirtualKeyCode: 13,
          text: type === "keyDown" ? "\r" : "",
        });
    };
    const entry = await read();
    for (const words of ["Packs, name, intro, links, colors, layout and artwork", "Editing needs proof you control this mint", "Token mint address"])
      assert.ok(entry.text.includes(words), words);
    assert.ok(entry.text.indexOf("Editing needs proof") < entry.text.indexOf("Token mint address"));
    await fill("mint", "invalid");
    await enter();
    await expectPage('document.body.innerText.includes("Paste one Solana token mint address")');
    // Ben pastes an explorer link: the field keeps the mint alone and names the token before Preview.
    await js(`(()=>{const input=document.querySelector("[name=mint]");input.focus();input.select();
      const data=new DataTransfer();data.setData("text","https://solscan.io/token/${mint}");
      input.dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true}))})()`);
    await expectPage(
      `document.querySelector("[name=mint]").value==="${mint}" && /Moon Club \\$MOON/.test(document.querySelector(".mint-found")?.innerText) && !document.querySelector(".studio-bar")`,
    );
    assert.ok(await js("document.documentElement.scrollWidth <= innerWidth"), "entry fits the window");
    await enter();
    await expectPage('document.body.innerText.includes("Moon Club") && !!document.querySelector(".studio-bar")');
    for (const word of [
      "Kasor",
      "Unofficial",
      "Preview",
      "Collector Crypt",
      "Pokémon",
      "$25",
      "75%",
      "25%",
      "Sold by Kasor",
      "$MOON",
    ])
      assert.ok((await read()).text.includes(word), word);
    assert.equal(await js('document.querySelector("article code").title'),mint);
    assert.ok(await js('!![...document.querySelectorAll("article button:disabled")].find(b=>b.textContent.includes("Rip · $25"))'));
    if (width > 500) {
      await expectPage('document.querySelector("[name=accent]").value==="#00ff00"');
      await expectPage(`(async()=>{
        const image=document.querySelector('article img[width="600"]');
        if(!image?.src.startsWith("data:"))return false;
        await image.decode();
        const ctx=document.createElement("canvas").getContext("2d");
        ctx.drawImage(image,-300,-506,600,1000);
        return ctx.getImageData(0,0,1,1).data[0]>240 && ctx.getImageData(65,0,1,1).data[0]<20;
      })()`);
    }
    if (width > 500) {
      for (const choice of ["Laptop", "Phone"]) {
        await js(`(${button(choice)}).click()`);
        await expectPage(`(${button(choice)}).getAttribute("aria-pressed")==="true"`);
      }
    } else {
      await expectPage(`!!(${button("Try Reveal")})`);
      assert.ok(
        await js(
          `(${button("Try Reveal")}).getBoundingClientRect().bottom <= document.querySelector("aside").getBoundingClientRect().top`,
        ),
        "drawer clears Reveal",
      );
    }
    const edit = button("Edit page");
    assert.ok(await js(`!!(${edit})`), "Edit page drawer");
    await js(`(${edit}).focus()`);
    await enter();
    await expectPage('document.querySelector("[name=community]").offsetWidth>0');
    for (const style of ["Poster", "Classic", "Foil"]) {
      await js(`(${button(style)}).click()`);
      await expectPage(`(${button(style)}).getAttribute("aria-pressed")==="true"`);
    }
    await fill("community", "Night Market");
    await fill("intro", "<script>alert(1)</script>");
    await fill("social", "javascript:alert(1)");
    await expectPage(
      'document.body.innerText.includes("HTTPS") && document.body.innerText.includes("plain text")',
    );
    assert.equal(await js('!!document.querySelector("main a[href^=javascript]")'), false);
    await fill("intro", "Moonlight club");
    await fill("social", "https://example.org/club");
    await expectPage('!!document.querySelector(`main a[href="https://example.org/club"]`)');
    await js(
      '(()=>{const f=document.querySelector("input[type=file]"); const dt=new DataTransfer();dt.items.add(new File(["<svg onload=alert(1)>"],"fake.png",{type:"image/png"}));f.files=dt.files;f.dispatchEvent(new Event("change",{bubbles:true}))})()',
    );
    await expectPage('document.body.innerText.includes("Choose a PNG")');
    assert.ok(await js("document.documentElement.scrollWidth<=innerWidth"));
    const tone = width < 500 ? "#ffffff" : "#000000";
    await js(`(async()=>{
 const canvas=document.createElement("canvas");
 canvas.width=canvas.height=100;
 const ctx=canvas.getContext("2d");
 ctx.fillStyle="red";ctx.fillRect(0,0,100,100);
 const blob=await new Promise(resolve=>canvas.toBlob(resolve));
 for(const f of document.querySelectorAll('input[type=file]')){
 const dt=new DataTransfer();dt.items.add(new File([blob],"logo.png",{type:"image/png"}));f.files=dt.files;f.dispatchEvent(new Event("change",{bubbles:true}));
 }
 })()`);
    await expectPage('!!document.querySelector("main header img")');
    await expectPage(`(async()=>{
 const image=document.querySelector('article img[width="600"]');
 if(!image||image.width<150)return false;
 await image.decode();
 const ctx=document.createElement("canvas").getContext("2d");
 ctx.drawImage(image,-300,-506,600,1000);
 const [r,g,b]=ctx.getImageData(0,0,1,1).data;
 return r>230&&g<20&&b<20;
 })()`);
    await js(
      `for(const input of document.querySelectorAll('input[type=color]')){Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"${tone}");input.dispatchEvent(new Event("input",{bubbles:true}))}`,
    );
    await expectPage(
      `getComputedStyle(document.querySelector('article h2')).color==='${width < 500 ? "rgb(0, 0, 0)" : "rgb(255, 255, 255)"}'`,
    );
    await js(`(${button("Done editing")}).click()`);
    await expectPage(`document.activeElement===(${edit})&&document.body.innerText.includes("Night Market")`);
    await expectPage(`!!(${button("Try Reveal")})`);
    await js(`(${button("Try Reveal")}).focus()`);
    await enter();
    await expectPage(
      width < 500
        ? '!!document.querySelector("[data-motion=reduce]")'
        : 'document.body.innerText.includes("Swipe across")',
    );
    for (const term of [mint, "75%", "Collector Crypt", "Unofficial", "$25"])
      assert.ok(await js(`document.querySelector("dialog[open]").innerText.includes("${term}")`), term);
    if (width < 500) await js(`(${button("Open")}).focus()`);
    await enter();
    await expectPage(
      'document.body.innerText.includes("Glimmer Otter") && document.body.innerText.includes("Try again")',
    );
    await js(`(${button("Try again")}).focus()`);
    await enter();
    await expectPage(`!!(${button("Try Reveal")})`);
    await js(`(${button("Change mint")}).click()`);
    await fill("mint", "11111111111111111111111111111111");
    await expectPage('document.querySelector(".mint-found")?.innerText.includes("No token details found")');
    await enter();
    await expectPage(
      'document.body.innerText.includes("Community Pack") && !document.body.innerText.includes("Night Market")',
    );
    // A read cancelled by the page can lose its interception ID before Chromium gets our reply.
    for (const result of await Promise.all(replies)) {
      if (!result.error) continue;
      if (!cancelled.has(result.networkId) || !result.error.message.includes("Invalid InterceptionId"))
        throw result.error;
    }
    assert.deepEqual(unexpected, []);
    console.log(width, "PASS identity, odds, uploads, keyboard Reveal and no transactional API requests");
    await close();
  }
} finally {
  browser.stop();
}
