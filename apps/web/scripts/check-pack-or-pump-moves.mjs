// Pack or Pump moves in place: another pack or another coin changes the address and the comparison, never the page.
//   BASE_URL=<a server with the CoinGecko keys> [SHOT_DIR=<folder>] node scripts/check-pack-or-pump-moves.mjs
// At 1440x900 and 390x844 it opens the $25 pack's Pack or Pump, waits for the trending chips, then picks another pack,
// a trending coin, on a laptop a coin's row in the table, and "This week's launches". After each it checks that the
// screen's own element is still there (nothing reloaded or was drawn again from scratch), that the address followed,
// and that nothing was asked of the server: no screen and no coin range. A chip's range comes with the chips, so its
// figures draw within 300 ms.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { attachTab, sleep, startChromium } from "./cdp.mjs";

const origin = new URL(process.env.BASE_URL ?? "http://localhost:3111").origin;
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const START = "pokemon_25";
const SIZES = [
  { name: "laptop", width: 1440, height: 900, mobile: false },
  { name: "phone", width: 390, height: 844, mobile: true },
];

let failed = 0;
const check = (ok, words, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${words}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};

const chromium = await startChromium({ name: "pack-or-pump-moves" });
try {
  const tab = await attachTab(chromium.cdpUrl, "about:blank");
  for (const size of SIZES) {
    await tab.send("Emulation.setDeviceMetricsOverride", { ...size, deviceScaleFactor: 1 });
    await tab.send("Emulation.setTouchEmulationEnabled", { enabled: size.mobile });
    await tab.send("Page.navigate", { url: `${origin}/packs/${START}/pack-or-pump` });
    const chips = `[...document.querySelectorAll("a.pop-chip")].filter((a) => a.textContent.includes("$"))`;
    assert(await tab.waitFor(`${chips}.length >= 2 && document.querySelectorAll("a.pop-pick").length >= 2`, 90_000),
      `${size.name}: the trending chips and the packs never drew`);
    // The board's own first read may still be arriving: count only what the moves ask for.
    await tab.waitFor(`performance.getEntriesByType("resource").some((r) => r.name.includes("/api/pack-or-pump"))`, 30_000);
    await tab.js('document.querySelector(".pop-page").dataset.stayed = "yes"; performance.clearResourceTimings(); true');
    const asked = () =>
      tab.js(`performance.getEntriesByType("resource").map((r) => new URL(r.name)).filter((u) => u.pathname.includes("/pack-or-pump") || u.pathname.startsWith("/api/coins/")).map((u) => u.pathname + u.search)`);
    const same = () => tab.js('document.querySelector(".pop-page")?.dataset.stayed === "yes"');
    const at = () => tab.js("location.pathname + location.search");
    const shot = async (step) => shots && (await tab.shot(join(shots, `${size.name}-${step}.png`)));

    const other = await tab.js(`(() => { const a = [...document.querySelectorAll("a.pop-pick")].find((a) => !a.hasAttribute("aria-current")); a.click(); return new URL(a.href).pathname; })()`);
    await tab.waitFor(`location.pathname === ${JSON.stringify(other)}`, 3_000);
    check(await same(), `${size.name}: another pack keeps the page`, await at());
    check((await at()) === other, `${size.name}: the address names the pack`, other);
    check(
      await tab.js(`document.querySelector("a.pop-pick[aria-current]")?.getAttribute("href") === ${JSON.stringify(other)}`),
      `${size.name}: the pack is marked chosen`,
    );

    const coin = await tab.js(`(() => { const a = ${chips}[0]; a.click(); return { href: new URL(a.href).pathname + new URL(a.href).search, words: a.textContent.trim() }; })()`);
    const started = Date.now();
    const drew = await tab.waitFor(
      `(() => { const f = [...document.querySelectorAll(".pop-range-fig.of-coin")]; return f.length === 3 && f.every((e) => e.textContent.startsWith("$")); })()`,
      300,
      20,
    );
    check(drew, `${size.name}: the chip's figures draw at once`, `${coin.words}, ${Date.now() - started} ms`);
    check(await same(), `${size.name}: a coin keeps the page`);
    check((await at()) === coin.href, `${size.name}: the address names the coin`, await at());
    await shot("coin");

    if (!size.mobile) {
      // A laptop lists every coin in a table: a row is the link that compares that coin further.
      const row = await tab.js(`(() => { const a = [...document.querySelectorAll(".pop-table a.pop-table-coin")].find((a) => !a.hasAttribute("aria-current")); a.click(); return { href: new URL(a.href).pathname + new URL(a.href).search, words: a.textContent.trim() }; })()`);
      await tab.waitFor(`location.search.length > 0 && location.href.endsWith(${JSON.stringify(row.href)})`, 300, 20);
      check((await at()) === row.href, `${size.name}: a table row compares its coin`, row.words);
      check(
        await tab.js(`document.querySelector(".pop-table tr.is-chosen a")?.textContent.trim() === ${JSON.stringify(row.words)}`),
        `${size.name}: the row is marked chosen`,
      );
      check(await same(), `${size.name}: a table row keeps the page`);
      await shot("row");
    }

    await tab.js(`[...document.querySelectorAll("a.pop-chip")].find((a) => a.textContent.includes("This week's launches")).click()`);
    await sleep(300);
    check(await same(), `${size.name}: this week's launches keeps the page`);
    check((await at()) === other, `${size.name}: the address drops the coin`, await at());

    const requests = await asked();
    check(requests.length === 0, `${size.name}: nothing was asked of the server`, requests.join(", "));
  }
} finally {
  await chromium.stop();
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
