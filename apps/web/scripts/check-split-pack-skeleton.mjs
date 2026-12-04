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

// The pack detail and split routes share the question cache. Hold only the split screen's pack read.
const fixtures = `
  const fetchOriginal = window.fetch.bind(window);
  const packGate = new Promise(resolve => { window.releasePack = resolve });
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.pathname === "/api/packs") {
      if (location.pathname === "${path}/split") await packGate;
      return Response.json({packs: [${JSON.stringify(pack)}]});
    }
    if (url.pathname === "/api/split/prices") return Response.json({questions: ${JSON.stringify(questions)}});
    if (url.pathname === "/api/split/list") return Response.json({splits: []});
    if (url.pathname === "/api/packs/pokemon_25") return Response.json({items: []});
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
const browser = await startChromium({ name: "split-pack-skeleton" });
try {
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const tab = await openTab(browser.cdpUrl, "about:blank");
    await tab.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 900 });
    await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN + fixtures });
    await tab.send("Page.navigate", { url: base + path });
    assert(await tab.waitFor('!!document.querySelector("a.split-card")', 30000), "Split this pack link");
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
    await tab.close();
  }
} finally {
  browser.stop();
}
