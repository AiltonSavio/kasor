// Ticket 61, live on devnet: a fresh browser profile that has never seen the purchase opens the app with the same
// wallet and must be told what the server knows.
//
//   BASE_URL=http://localhost:3154 WALLET_KEY_FILE=<throwaway devnet key file> EXPECT=pending PACK=pokemon_25 \
//     [SHOT_DIR=<folder>] node scripts/check-settle-second-browser.mjs
//   ... EXPECT=card CARD=<the Card's address> node scripts/check-settle-second-browser.mjs
//
// EXPECT=pending: a pack is paid and not opened. Your Cards must say so and must not invite a first Rip; the pack page's
// Rip must be off with the same sentence. EXPECT=card: Your Cards must link to exactly that Card.
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openTab, sleep, startChromium } from "./cdp.mjs";

const BASE = process.env.BASE_URL ?? "http://localhost:3154";
const { WALLET_KEY_FILE, EXPECT, CARD, PACK, SHOT_DIR } = process.env;
if (!WALLET_KEY_FILE || (EXPECT !== "pending" && EXPECT !== "card") || (EXPECT === "card" && !CARD)) {
  console.error("WALLET_KEY_FILE and EXPECT=pending|card (with CARD=<address>) are required");
  process.exit(2);
}
const seed = JSON.parse(readFileSync(WALLET_KEY_FILE, "utf8")).slice(0, 32);
let failed = false;
const check = (label, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed = true;
};
const shot = async (tab, name) => {
  if (!SHOT_DIR) return;
  mkdirSync(SHOT_DIR, { recursive: true });
  await tab.shot(join(SHOT_DIR, name));
};

const browser = await startChromium({ name: "settle-second" });
try {
  const tab = await openTab(browser.cdpUrl, `${BASE}/terms`);
  await tab.waitFor(`location.href.startsWith(${JSON.stringify(BASE)}) && document.readyState === "complete"`, 60_000);
  const stored = await tab.js(`Object.keys(localStorage).length`);
  check("the profile is fresh: nothing in its storage", stored === 0, `${stored} keys`);
  await tab.js(
    `localStorage.setItem("card-margin:wallet", "demo"); localStorage.setItem("card-margin:demo-wallet", ${JSON.stringify(JSON.stringify(seed))}); localStorage.setItem("card-margin:guide-seen", "1"); 1`,
  );
  await tab.js(`location.href = ${JSON.stringify(`${BASE}/cards`)}; 1`);
  await tab.waitFor(`location.pathname === "/cards" && !!document.querySelector(".site-header .account-menu")`, 60_000);
  const text = () => tab.js(`document.querySelector("main")?.innerText ?? ""`);

  if (EXPECT === "pending") {
    const sentence = "Your last payment is confirmed. The pack will appear here as soon as Collector Crypt opens it.";
    const seen = await tab.waitFor(`(document.querySelector("main")?.innerText ?? "").includes(${JSON.stringify(sentence)})`, 60_000);
    check("Your Cards says the payment is confirmed and the pack will appear", seen, (await text()).replace(/\s+/g, " ").slice(0, 160));
    await sleep(3000);
    check("Your Cards does not invite a first Rip meanwhile", !(await text()).includes("Rip a pack to get your first"));
    await shot(tab, "second-browser-pending-cards.png");
    await tab.js(`location.href = ${JSON.stringify(`${BASE}/packs/${PACK}`)}; 1`);
    const off = await tab.waitFor(
      `[...document.querySelectorAll("button")].some((b) => /^Rip/.test(b.innerText.trim()) && b.disabled)`,
      60_000,
    );
    check("the pack page's Rip is off", off);
    check("with the same sentence", (await tab.js(`document.body.innerText`)).includes(sentence));
    await shot(tab, "second-browser-pending-pack.png");
  } else {
    const link = `a[href="/cards/${CARD}"]`;
    const seen = await tab.waitFor(`!!document.querySelector(${JSON.stringify(link)})`, 90_000);
    check("Your Cards links to exactly the Card the server delivered", seen, link);
    const row = await tab.js(`document.querySelector(${JSON.stringify(link)})?.closest("li")?.innerText ?? ""`);
    check("the row names the Card", row.trim().length > 0, row.replace(/\s+/g, " ").slice(0, 100));
    check("no pack is reported as still opening", !/still being confirmed|payment is confirmed/.test(await text()));
    await shot(tab, "second-browser-card.png");
    await tab.js(`location.href = ${JSON.stringify(`${BASE}/packs/${PACK ?? "pokemon_25"}`)}; 1`);
    const on = await tab.waitFor(
      `[...document.querySelectorAll("button")].some((b) => /^Rip/.test(b.innerText.trim()) && !b.disabled)`,
      60_000,
    );
    check("Rip is on again", on);
  }
  await tab.close();
} finally {
  browser.stop();
}
process.exit(failed ? 1 : 0);
