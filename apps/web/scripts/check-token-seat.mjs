// @ts-check
// A member takes a Pack Split seat with a token, on a phone-sized screen, up to the wallet's approval. Run against a
// MAINNET dev server (token seats are mainnet only), read-only: nothing is signed or sent. The fixture wallet keeps the
// transaction it was asked to sign and declines it; this script then checks that transaction.
//
//   SIM_WALLET=<a mainnet address that holds a token> BASE_URL=http://localhost:<port> [TOKEN=<symbol>] \
//     [SHOT_DIR=<folder>] node scripts/check-token-seat.mjs
//
// TOKEN picks the token to pay with by its symbol; without it, the first that can pay.
//
// The server needs NEXT_PUBLIC_NETWORK=mainnet, RPC_UPSTREAM_URL, MAINNET_RPC_URL and a CoinGecko key.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { getCompiledTransactionMessageDecoder, getTransactionDecoder } from "@solana/kit";
import { openTab, STORIES_SEEN, setPhoneMetrics, startChromium } from "./cdp.mjs";

const base = process.env.BASE_URL ?? "http://localhost:3111";
const wallet = process.env.SIM_WALLET;
if (!wallet) throw new Error("Set SIM_WALLET to a mainnet address that holds a token.");
const shots = process.env.SHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });
const KASOR = "DApmD54mytd2rJ8G3Yj9bBj8fw14Acqp1NMq11BwjfTh";
const JOIN_SPLIT = [19, 88, 245, 109, 10, 191, 51, 142];
const PACKET = 1232;

const browser = await startChromium({ name: "token-seat" });
try {
  const tab = await openTab(browser.cdpUrl, "about:blank");
  await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: STORIES_SEEN });
  await tab.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  await setPhoneMetrics(tab, 2);
  await tab.send("Page.navigate", { url: `${base}/dev/screens/split-token-take?wallet=${wallet}` });
  /** @param {string} name */
  const shot = async (name) => (shots ? tab.shot(join(shots, `${name}.png`)) : undefined);

  assert(
    await tab.waitFor("!!document.querySelector('.split-token-link')", 120_000),
    "the token link is drawn",
  );
  assert(
    await tab.js(
      "[...document.querySelectorAll('.split-joining')].some((p) => p.textContent.includes('2 of 4 taken'))",
    ),
    "the panel joins the filling split",
  );
  await shot("1-link");
  await tab.tap("document.querySelector('.split-token-link')");
  assert(await tab.waitFor("!!document.querySelector('dialog[open] .token-pay')"), "the sheet opens");
  assert(
    await tab.waitFor("!!document.querySelector('dialog[open] button.tp-row')", 60_000),
    "a token can pay",
  );
  const sheet = await tab.js("document.querySelector('dialog[open]').innerText");
  assert.match(sheet, /Pay your seat with a token/);
  assert.match(sheet, /USDC seat · its price stays in USDC/);
  console.log("PASS: the sheet lists the wallet's tokens with CoinGecko's verdicts");
  await shot("2-list");

  const row = `[...document.querySelectorAll('dialog[open] button.tp-row')].find((r) => ${JSON.stringify(process.env.TOKEN ?? "")} === "" || r.querySelector('.tp-symbol').textContent === ${JSON.stringify(process.env.TOKEN ?? "")})`;
  assert(await tab.js(`!!${row}`), `${process.env.TOKEN} can pay`);
  const token = await tab.js(`${row}.querySelector('.tp-symbol').textContent`);
  await tab.tap(row);
  const swap = `[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.includes('and take seat'))`;
  assert(await tab.waitFor(`!!${swap}`, 60_000), `a live quote for ${token}`);
  const quote = await tab.js("document.querySelector('dialog[open]').innerText");
  assert.match(quote, /One approval: the swap and the seat go together/);
  const spend = await tab.js("document.querySelector('dialog[open] .tp-spend-figure').textContent.trim()");
  console.log(`PASS: a live Jupiter quote: ${spend} for the seat`);
  await shot("3-quote");

  await tab.tap(swap);
  assert(await tab.waitFor("!!window.seatToSign", 60_000), "the wallet is asked to approve");
  assert(
    await tab.waitFor(
      "document.querySelector('dialog[open]')?.innerText.includes('You declined in your wallet')",
    ),
  );
  await shot("4-declined");

  const bytes = Buffer.from(await tab.js("window.seatToSign"), "base64");
  const tx = getTransactionDecoder().decode(bytes);
  const message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  assert("instructions" in message);
  const programs = message.instructions.map((ix) => message.staticAccounts[ix.programAddressIndex]);
  const last = message.instructions.at(-1);
  assert(bytes.length <= PACKET, `${bytes.length} bytes fits ${PACKET}`);
  assert.equal(Object.keys(tx.signatures).length, 1, "one signer: the member");
  assert.equal(Object.keys(tx.signatures)[0], wallet);
  assert.equal(programs.at(-1), KASOR, "the seat is the last instruction");
  assert.deepEqual([...(last?.data ?? []).slice(0, 8)], JOIN_SPLIT, "it is join_split");
  assert(
    programs.some((program) => program === "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4"),
    "Jupiter's swap comes before it",
  );
  console.log(
    `PASS: one approval asked for one transaction of ${bytes.length} bytes: ${programs.length} instructions, the swap then join_split`,
  );
} finally {
  await browser.stop();
}
