import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TokensTable, TokenTiles } from "@/components/tokens/TokensView";
import { mintPath, tokensPath } from "@/lib/routes";
import type { ClaimedToken } from "@/lib/tokenPack/claimed";

const WIF_MINT = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const BONK_MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
// WIF sold 214 Packs ($10,700, $267.50 to its owner); Bonk was claimed today and has sold none; TRUMP is one of Solana's
// largest tokens, on Kasor with neither a page nor a Pack.
const WIF: ClaimedToken = {
  mint: WIF_MINT,
  name: "dogwifhat",
  symbol: "WIF",
  image: "https://coin-images.coingecko.com/wif.png",
  priceUsd: 0.412,
  marketCapUsd: 411_400_000,
  claimed: true,
  claimedAt: Date.UTC(2026, 11, 16, 12),
  packs: 214,
  recentPacks: 38,
  volume: "10700000000",
};
const BONK: ClaimedToken = {
  mint: BONK_MINT,
  name: "Bonk",
  symbol: "BONK",
  claimed: true,
  packs: 0,
  recentPacks: 0,
  volume: "0",
};
const TRUMP: ClaimedToken = {
  mint: "6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN",
  name: "Official Trump",
  symbol: "TRUMP",
  marketCapUsd: 278_539_510,
  claimed: false,
  packs: 0,
  recentPacks: 0,
  volume: "0",
};
const many = (count: number) =>
  Array.from({ length: count }, (_, n) => ({
    ...TRUMP,
    mint: `mint-${n}`,
    symbol: `T${n}`,
    marketCapUsd: 1e9 - n,
  }));
const tiles = (tokens: ClaimedToken[]) =>
  renderToStaticMarkup(<TokenTiles tokens={tokens} sort="hot" onSort={() => undefined} />);
const table = (tokens: ClaimedToken[], page = 1) =>
  renderToStaticMarkup(<TokensTable tokens={tokens} sort="hot" page={page} onSort={() => undefined} />);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const href = (path: string) => `href="${path.replace(/&/g, "&amp;")}"`;

describe("the tokens under the search", () => {
  it("are headed Tokens, each a tile opening its token's page, ranked, with its market and Kasor figures", () => {
    const html = tiles([BONK, WIF]);
    expect(text(html)).toContain(" Tokens ");
    expect(text(html)).not.toContain("Claimed tokens");
    expect(html).toContain(href(mintPath(WIF_MINT)));
    expect(html).toContain(href(mintPath(BONK_MINT)));
    const words = text(html);
    expect(words).toContain("#1 dogwifhat");
    expect(words).toMatch(/#2 (B )?Bonk/);
    for (const figure of ["$0.412", "$411M", "38", "214", "$10,700.00"]) expect(words).toContain(figure);
    expect(words).not.toContain("Owner earned");
    expect(words).not.toContain("Claimed");
    expect(words).not.toContain("Dec 16");
  });

  it("show the first six, and lead to every token on the Tokens page in the same order", () => {
    const html = renderToStaticMarkup(<TokenTiles tokens={many(9)} sort="volume" onSort={() => undefined} />);
    expect(html.match(/class="tk-claimed-tile"/g)).toHaveLength(6);
    expect(text(html)).toContain("See all tokens");
    expect(html).toContain(href(tokensPath("volume", 1)));
  });

  it("show a token with no rips as zeros, not blanks, and an unclaimed one with no owner", () => {
    const claimed = text(tiles([BONK]));
    expect(claimed).toMatch(/Packs 7d 0 /);
    expect(claimed).toMatch(/Volume \$0\.00 /);
    const unclaimed = text(tiles([TRUMP]));
    expect(unclaimed).toMatch(/Volume \$0\.00 /);
    expect(unclaimed).not.toContain("Unclaimed");
  });

  it("offer the three orders", () => {
    for (const order of ["Hot 7d", "New", "Volume"]) expect(text(tiles([WIF]))).toContain(order);
    expect(text(tiles([WIF]))).not.toContain("Mine");
  });

  it("draw nothing while there are no tokens to show", () => {
    expect(renderToStaticMarkup(<TokenTiles tokens={undefined} sort="hot" onSort={() => undefined} />)).toBe(
      "",
    );
  });
});

describe("the Tokens page", () => {
  it("lists twelve tokens a page in a table, ranked from where the page starts", () => {
    const html = table(many(26), 2);
    expect(html).toContain("<table");
    const words = text(html);
    const ranks = [...html.matchAll(/tk-claimed-rank">(\d+)</g)].map((rank) => Number(rank[1]));
    expect(ranks).toEqual(Array.from({ length: 12 }, (_, n) => 13 + n));
    expect(words).toContain("13 T Official Trump");
  });

  it("says each token's price and market cap under its name too, for a phone, where those columns go", () => {
    const words = text(table([WIF]));
    expect(words).toContain("WIF · $0.412 Market cap $411M");
    expect(text(tiles([WIF]))).not.toContain("Market cap $411M 38");
  });

  it("marks the order, so the figure it goes by stands out", () => {
    expect(table([WIF])).toContain('data-sort="hot"');
  });

  it("says which page it is and leads to the pages either side", () => {
    const html = table(many(26), 2);
    expect(text(html)).toContain("Page 2 of 3");
    expect(html).toContain(href(tokensPath("hot", 1)));
    expect(html).toContain(href(tokensPath("hot", 3)));
    expect(tokensPath("hot", 1)).toBe("/tokens");
    expect(tokensPath("new", 3)).toBe("/tokens?sort=new&page=3");
  });

  it("offers no page before the first or after the last, and no pager for one page", () => {
    const first = table(many(13), 1);
    expect(first).toContain('aria-disabled="true"');
    expect(text(table(many(5), 1))).not.toContain("Page 1 of 1");
  });

  it("shows dashes for price and market cap on an unpriced token, and keeps the short address visible beside a metadata name", () => {
    const GREED: ClaimedToken = {
      mint: "B8iB88kKJvwjba3fAqFA6dX4WTLRHvguJw7HCKCpump",
      name: "Pot Of Greed",
      symbol: "GREED",
      image: "/api/tokens/image?mint=B8iB88kKJvwjba3fAqFA6dX4WTLRHvguJw7HCKCpump",
      fromMetadata: true,
      claimed: true,
      packs: 0,
      recentPacks: 0,
      volume: "0",
    };
    const html = table([GREED]);
    const words = text(html);
    expect(words).toContain("Pot Of Greed");
    expect(words).toContain("GREED");
    expect(words).toContain("B8iB…pump");
    expect(html).toContain('data-label="Price">–<');
    expect(html).toContain('data-label="Market cap">–<');
  });
});
