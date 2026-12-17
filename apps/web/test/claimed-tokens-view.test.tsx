import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ClaimedTokensView } from "@/components/tokens/ClaimedTokensView";
import type { ClaimedToken } from "@/lib/tokenPack/claimed";
import { mintPath } from "@/lib/tokenPack/mintPath";

const WIF_MINT = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const BONK_MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
// WIF sold 214 Packs ($10,700, $267.50 to its owner); Bonk was claimed today and has sold none.
const WIF: ClaimedToken = {
  mint: WIF_MINT,
  name: "dogwifhat",
  symbol: "WIF",
  image: "https://coin-images.coingecko.com/wif.png",
  priceUsd: 0.412,
  marketCapUsd: 411_400_000,
  claimedAt: Date.UTC(2026, 11, 16, 12),
  packs: 214,
  recentPacks: 38,
  volume: "10700000000",
  earned: "267500000",
};
const BONK: ClaimedToken = {
  mint: BONK_MINT,
  name: "Bonk",
  symbol: "BONK",
  packs: 0,
  recentPacks: 0,
  volume: "0",
  earned: "0",
};
const draw = (tokens: ClaimedToken[]) =>
  renderToStaticMarkup(<ClaimedTokensView tokens={tokens} sort="hot" onSort={() => undefined} />);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("the claimed tokens' list", () => {
  it("draws a short list as tiles, each opening its token's page with its market and Kasor figures", () => {
    const html = draw([WIF, BONK]);
    expect(html).toContain('data-layout="tiles"');
    expect(html).toContain(`href="${mintPath(WIF_MINT).replace(/&/g, "&amp;")}"`);
    expect(html).toContain(`href="${mintPath(BONK_MINT).replace(/&/g, "&amp;")}"`);
    const words = text(html);
    for (const figure of [
      "dogwifhat",
      "WIF",
      "$0.412",
      "$411M",
      "38",
      "214",
      "$10,700.00",
      "$267.50",
      "Dec 16",
    ])
      expect(words).toContain(figure);
  });

  it("shows a token with no rips as zeros, not blanks", () => {
    const words = text(draw([BONK]));
    expect(words).toMatch(/Packs 7d 0 /);
    expect(words).toMatch(/Volume \$0\.00 /);
    expect(words).toMatch(/Owner earned \$0\.00 /);
  });

  it("draws ten tokens or more as a table", () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ ...BONK, mint: `${BONK_MINT.slice(0, -1)}${i}` }));
    expect(draw(many)).toContain('data-layout="table"');
  });

  it("offers the three orders", () => {
    const html = draw([WIF]);
    for (const order of ["Hot 7d", "New", "Volume"]) expect(text(html)).toContain(order);
  });
});
