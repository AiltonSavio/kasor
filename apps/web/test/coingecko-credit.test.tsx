import { readdirSync, readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { CoinGeckoLink, CoinGeckoWords } from "@/components/tokens/CoinGeckoLink";
import { ATTRIBUTION, PRICE_CREDIT } from "@/lib/coingeckoCredit";

it("links the muted label and the official lockup together", () => {
  const html = renderToStaticMarkup(<CoinGeckoLink attribution={ATTRIBUTION} />);
  expect(html).toContain(`href="${ATTRIBUTION.url.replaceAll("&", "&amp;")}"`);
  expect(html).toMatch(
    /Data powered by<\/span><img src="\/coingecko-api.svg" alt="CoinGecko API" width="110" height="20"\/><\/a>/,
  );
});

it("only CoinGeckoLink draws the credit on screens", () => {
  const duplicates = readdirSync("src", { recursive: true, encoding: "utf8" }).filter(
    (file) =>
      file.endsWith(".tsx") &&
      file !== "components/tokens/CoinGeckoLink.tsx" &&
      /powered\s+by\s+CoinGecko|Data powered by|Coin prices from CoinGecko|\/coingecko-api\.svg|attribution\.text|\/brand\/coingecko\.svg/i.test(
        readFileSync(`src/${file}`, "utf8"),
      ),
  );
  expect(duplicates).toEqual([]);
});

it("draws the credit only on the screens that are about a token's market data", () => {
  const drawing = readdirSync("src", { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx") && /<CoinGeckoLink\b/.test(readFileSync(`src/${file}`, "utf8")))
    .sort();
  expect(drawing).toEqual([
    "components/PackOrPumpLine.tsx",
    "components/PackOrPumpScreen.tsx",
    "components/PreviewVerdicts.tsx",
    "components/developers/DeveloperPage.tsx",
    "components/tokens/CreatorEntryView.tsx",
    "components/tokens/MintStore.tsx",
    "components/tokens/TokenFindView.tsx",
    "components/tokens/TokenPacksView.tsx",
  ]);
});

it("writes the credit in words as CoinGecko's guide words it, linked to CoinGecko", () => {
  const html = renderToStaticMarkup(<CoinGeckoWords />);
  expect(html).toContain(">Price data by CoinGecko</a>");
  expect(html).toContain(`href="${PRICE_CREDIT.url.replaceAll("&", "&amp;")}"`);
  expect(new URL(PRICE_CREDIT.url).hostname).toBe("www.coingecko.com");
  expect(new URL(PRICE_CREDIT.url).pathname).toBe("/");
});

it("writes the credit in words only through CoinGeckoWords, beside a price no lockup stands by", () => {
  const sources = readdirSync("src", { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file))
    .map((file) => [file, readFileSync(`src/${file}`, "utf8")] as const);
  const using = sources.filter(([, text]) => /<CoinGeckoWords\b/.test(text)).map(([file]) => file);
  expect(using.sort()).toEqual([
    "components/OwnedScreen.tsx",
    "components/SiteFooter.tsx",
    "components/TokenPaySheet.tsx",
  ]);
  const spelling = sources
    .filter(([, text]) => /(Price data|prices) by CoinGecko/.test(text))
    .map(([file]) => file);
  expect(spelling).toEqual(["lib/coingeckoCredit.ts"]);
});
