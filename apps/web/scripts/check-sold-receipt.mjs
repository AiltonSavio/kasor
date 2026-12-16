// @ts-check
import assert from "node:assert/strict";

/**
 * @param {import("./cdp.mjs").Tab} tab
 * @param {{sale:{amount:string},swap?:unknown,destination?:string,rehearsedSwap?:{rehearsed:boolean,mint:string,amount:string,decimals:number}}} session
 * @param {string} symbol
 */
export async function checkSoldReceipt(tab, session, symbol) {
  const cents = (BigInt(session.sale.amount) + 5000n) / 10000n;
  const usdc = `${(cents / 100n).toLocaleString("en-US")}.${String(cents % 100n).padStart(2, "0")} USDC`;
  let expected = usdc;
  assert.equal(session.swap, undefined);
  if (session.destination) {
    const swap = session.rehearsedSwap;
    assert.equal(swap?.rehearsed, true);
    assert.equal(swap.mint, session.destination);
    const units = BigInt(swap.amount);
    const one = 10n ** BigInt(swap.decimals);
    const fraction = String(units % one)
      .padStart(swap.decimals, "0")
      .replace(/0+$/, "");
    expected = `${(units / one).toLocaleString("en-US")}${fraction ? `.${fraction}` : ""} ${symbol}`;
  } else assert.equal(session.rehearsedSwap, undefined);
  assert(
    await tab.waitFor(
      `document.querySelector(".sold-got")?.textContent === ${JSON.stringify(expected)}`,
      60000,
    ),
    expected,
  );
  if (session.destination)
    assert.equal(await tab.js('document.querySelector(".sold-from")?.textContent'), `From ${usdc}`);
  assert.equal(await tab.js('Boolean(document.querySelector(".sold-swap,dialog[open]"))'), false);
  assert.doesNotMatch(
    await tab.js('document.querySelector(".sold-page").innerText'),
    /worth about|simulated|keep USDC|swap into|waits for you/i,
  );
}
