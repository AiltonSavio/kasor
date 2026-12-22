import { readdirSync, readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { CoinGeckoWords } from "@/components/tokens/CoinGeckoWords";
import { PRICE_CREDIT } from "@/lib/coingeckoCredit";

it("draws no CoinGecko logo and says no Powered by on any screen", () => {
  const drawing = readdirSync("src", { recursive: true, encoding: "utf8" }).filter(
    (file) =>
      file.endsWith(".tsx") &&
      /powered\s+by\s+CoinGecko|Data powered by|coingecko[\w-]*\.svg|attribution\.text/i.test(
        readFileSync(`src/${file}`, "utf8"),
      ),
  );
  expect(drawing).toEqual([]);
});

it("writes the credit in words as CoinGecko's guide words it, linked to CoinGecko", () => {
  const html = renderToStaticMarkup(<CoinGeckoWords />);
  expect(html).toContain(">Price data by CoinGecko</a>");
  expect(html).toContain(`href="${PRICE_CREDIT.url.replaceAll("&", "&amp;")}"`);
  expect(new URL(PRICE_CREDIT.url).hostname).toBe("www.coingecko.com");
  expect(new URL(PRICE_CREDIT.url).pathname).toBe("/");
});

it("writes the credit only through CoinGeckoWords: in the footer, in the sheet over it and beside a Card's worth", () => {
  const sources = readdirSync("src", { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file))
    .map((file) => [file, readFileSync(`src/${file}`, "utf8")] as const);
  const using = sources.filter(([, text]) => /<CoinGeckoWords\b/.test(text)).map(([file]) => file);
  expect(using.sort()).toEqual([
    "components/OwnedScreen.tsx",
    "components/SiteFooter.tsx",
    "components/tokenPay/SheetBody.tsx",
  ]);
  const spelling = sources
    .filter(([, text]) => /(Price data|prices) by CoinGecko/.test(text))
    .map(([file]) => file);
  expect(spelling).toEqual(["lib/coingeckoCredit.ts"]);
});
