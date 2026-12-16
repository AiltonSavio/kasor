import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

it("mounts the sale run only through one Card screen in the Card layout", () => {
  const src = join(import.meta.dirname, "../src");
  const files = readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((path) => /\.tsx?$/.test(path))
    .map((path) => ({ path, source: readFileSync(join(src, path), "utf8") }));
  const calls = (pattern: RegExp) =>
    files.flatMap(({ path, source }) => Array.from(source.matchAll(pattern), () => path)).sort();
  const choices = "components/tokens/useCheckoutChoices.ts";
  const card = "components/tokens/CardCheckout.tsx";
  const shelf = "components/tokens/useTokenCheckout.ts";
  expect(calls(/<CardScreen\b/g)).toEqual(["app/cards/[card]/layout.tsx"]);
  expect(calls(/(?<!function )\buseCardSale\s*\(/g)).toEqual(["components/CardScreen.tsx"]);
  expect(calls(/(?<!function )\buseCardCheckout\s*\(/g)).toEqual([card]);
  expect(calls(/(?<!function )\buseCheckoutChoices\s*\(/g)).toEqual([card, shelf]);
  expect(calls(/useCheckoutChoices\(\{[^}]*offersSale:\s*false/g)).toEqual([shelf]);
  expect(calls(/(?<!function )\buseCheckoutRun\s*\(/g)).toEqual([choices]);
});

it("describes the delivery requirement in the App record documentation", () => {
  for (const path of [
    "../../../docs/adr/0015-pack-checkout-ends-on-a-sale-read-from-the-chain.md",
    "../../../packages/checkout/README.md",
    "../src/lib/developers/checkoutGuide.ts",
  ]) {
    const record = readFileSync(join(import.meta.dirname, path), "utf8")
      .split("\n")
      .find((line) => line.includes("/api/checkout/rips?app="));
    expect(record, path).toMatch(/paid and delivered/i);
  }
});
