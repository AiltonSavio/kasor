import { readdirSync, readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { CoinGeckoLink } from "@/components/tokens/CoinGeckoLink";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";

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
    "components/tokens/TokenFindView.tsx",
    "components/tokens/TokenPacksView.tsx",
  ]);
});

it("writes the plain credit once, in the site footer", () => {
  const writing = readdirSync("src", { recursive: true, encoding: "utf8" }).filter(
    (file) =>
      /\.tsx?$/.test(file) &&
      /\bFOOTER_CREDIT\b|prices by CoinGecko/.test(readFileSync(`src/${file}`, "utf8")),
  );
  expect(writing.sort()).toEqual(["components/SiteFooter.tsx", "lib/coingeckoCredit.ts"]);
});
