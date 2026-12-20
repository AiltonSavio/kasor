import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
const rule = (selector: string) =>
  css.match(new RegExp(`\\n${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([^}]*)\\}`))?.[1] ?? "";

it("the pay sheet's CoinGecko line takes taps across the gaps beside it, and no further, without changing its look", () => {
  const gap = Number(rule(".token-pay").match(/--tp-row-gap: (\d+)px;/)?.[1]);
  expect(rule(".token-pay")).toMatch(/gap: var\(--tp-row-gap\);/);
  expect(rule(".token-pay .cg-words")).toMatch(/position: relative;/);
  expect(rule(".token-pay .cg-words")).not.toMatch(/padding|margin|height/);
  const after = rule(".token-pay .cg-words::after");
  expect(after).toMatch(/content: "";\s*position: absolute;/);
  expect(after).toMatch(/inset: calc\(-1 \* var\(--tp-row-gap\)\) 0;/);
  // Its 15 px line and a gap above and below: ui-baseline's tap check asks for 21 px either side of the middle.
  expect(15 + 2 * gap).toBeGreaterThanOrEqual(42);
});
