import assert from "node:assert/strict";
import { openTab, startChromium, STORIES_SEEN } from "./cdp.mjs";

const base = process.env.BASE_URL ?? "http://localhost:3111";
const path = "/packs/pokemon_25";
const pack = {
  code: "pokemon_25", name: "Pokémon Meadow", category: { id: "pokemon", label: "Pokémon" },
  price: 25, buybackPct: 85, isPublic: true,
  tiers: [{ key: "common", odds: 1, from: 13, to: 30, stock: 10 }],
};
const questions = [{
  id: "gen1", title: "Is it a Gen 1 Pokémon?",
  answers: [{ label: "Gen 1", price: "10000000", odds: 40 }, { label: "Other", price: "15000000", odds: 60 }],
}];

// Release the split offer, its artwork and the split screen's pack read independently.
const fixtures = `
  const fetchOriginal = window.fetch.bind(window);
  const pricesGate = new Promise(resolve => { window.releasePrices = resolve });
  const artGate = new Promise(resolve => { window.releaseArt = resolve });
  const packGate = new Promise(resolve => { window.releasePack = resolve });
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.pathname === "/api/packs") {
      if (location.pathname === "${path}/split") await packGate;
      return Response.json({packs: [${JSON.stringify(pack)}]});
    }
    if (url.pathname === "/api/split/prices") {
      const offered = await pricesGate;
      return Response.json({questions: offered ? ${JSON.stringify(questions)} : []});
    }
    if (url.pathname === "/api/split/list") return Response.json({splits: []});
    if (url.pathname === "/api/packs/pokemon_25") {
      if (url.searchParams.get("view") === "pulls") {
        window.readingArt = true;
        await artGate;
      }
      return Response.json({items: []});
    }
    return fetchOriginal(input, init);
  };
`;
const measure = `(() => {
  const box = sel => {
    const r = document.querySelector(sel)?.getBoundingClientRect();
    return r && { x: r.x, y: r.y, width: r.width, height: r.height };
  };
  return { art: box(".split-pack-stage-art"), panel: box(".split-panel"), title: box(".pack-title"), stage: box(".split-pack-stage") };
})()`;
async function checkSplitButton(tab, page) {
  await tab.send("Page.navigate", { url: base + page });
  const selector = page === "/" ? ".pack-info" : ".pack-page-main";
  const card = `document.querySelector('${selector} .split-card')`;
  const busy = `${card}?.matches('div[aria-busy=true]')`;
  const bounds = `${card}.getBoundingClientRect().toJSON()`;
  assert(await tab.waitFor(`!document.querySelector(".sk-packs, .sk-pack-page") && ${busy}`), "split placeholder while reading prices");
  await tab.js("document.fonts.ready.then(() => true)");
  const before = await tab.js(bounds);
  await tab.js("window.releasePrices(true)");
  assert(await tab.waitFor(`window.readingArt && ${busy}`), "split placeholder while reading artwork");
  await tab.js("window.releaseArt()");
  assert(await tab.waitFor(`${card}?.matches('a[href="${path}/split"]')`), "split link ready");
  assert.deepEqual(await tab.js(bounds), before, "the link fills the placeholder's box on " + page);
}

const browser = await startChromium({ name: "split-pack-skeleton" });
try {
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const tab = await openTab(browser.cdpUrl, "about:blank");
    await tab.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 900 });
    await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN + fixtures });
    await checkSplitButton(tab, "/");
    await checkSplitButton(tab, path);
    await tab.js('document.querySelector("a.split-card").click()');
    assert(await tab.waitFor('!!document.querySelector(".split-pack-page [aria-busy=true]")', 30000), "loading state");
    await tab.js("document.fonts.ready.then(() => true)");
    const before = await tab.js(measure);
    assert(before.art && before.panel, "the loading state has the split pack art and panel");
    await tab.js("window.releasePack()");
    assert(await tab.waitFor('!!document.querySelector("button.split-answer")'), "loaded split");
    const after = await tab.js(measure);
    for (const layout of [before, after]) {
      if (width >= 900) {
        assert(layout.stage.x + layout.stage.width <= layout.panel.x, "pack left of the panel");
        assert.equal(layout.title.y, layout.panel.y, "both columns start on the same row");
      } else {
        assert(layout.stage.y + layout.stage.height <= layout.panel.y, "pack above the panel");
      }
    }
    for (const part of ["stage", "art", "panel"]) {
      assert.equal(before[part].x, after[part].x, part + " keeps its horizontal position");
      assert.equal(before[part].width, after[part].width, part + " keeps its width");
    }
    // A long pack name can wrap. Measure vertical spacing from the bottom of the title.
    const gap = layout => layout.stage.y - (layout.title.y + layout.title.height);
    assert.equal(gap(before), gap(after), "spacing between the title and stage");
    console.log(`PASS Split this pack keeps its loading layout at ${width}×${height}`);
    await tab.send("Page.navigate", { url: base + path });
    assert(await tab.waitFor('!!document.querySelector(".pack-page-main .split-card[aria-busy=true]")'));
    await tab.js("window.releasePrices(false)");
    assert(await tab.waitFor('!!document.querySelector(".pack-page-main .pack-face") && !document.querySelector(".split-card")'), "an unavailable split leaves no button");
    assert.equal(await tab.js("!!window.readingArt"), false, "no artwork read for an unavailable split");
    await tab.close();
  }
} finally {
  browser.stop();
}
