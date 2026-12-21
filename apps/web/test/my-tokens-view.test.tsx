import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MyTokensView } from "@/components/tokens/MyTokensView";
import type { MyTokens } from "@/lib/data/myTokens";
import { HOME, mintPath, TOKENS } from "@/lib/routes";
import { type HeldToken, NO_PRICE_REASON } from "@/lib/tokenPack/held";

const WIF: HeldToken = {
  chain: "Solana",
  mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
  name: "dogwifhat",
  symbol: "WIF",
  liquidityUsd: 9_000_000,
  listed: true,
  supported: true,
  valueUsd: 1240.15,
  value: "$1,240.15",
};
const MCAT: HeldToken = {
  chain: "Solana",
  mint: "6Mv4hEyudmHQNSsPwAsgKd2amDwumto6GMjE1iWpgQX8",
  name: "MoonCat",
  symbol: "MCAT",
  liquidityUsd: 0,
  listed: false,
  supported: false,
  reason: NO_PRICE_REASON,
};
const draw = (list: MyTokens) =>
  renderToStaticMarkup(<MyTokensView list={list} onConnect={() => undefined} />);
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();

describe("My tokens", () => {
  it("asks a visitor with no wallet to connect one", () => {
    const html = draw({ kind: "connect" });
    expect(text(html)).toBe("Connect a wallet to see the tokens you hold. Connect wallet");
  });

  it("says it is reading while the wallet is read", () => {
    expect(text(draw({ kind: "reading" }))).toBe("Reading your tokens…");
  });

  it("says a failed read failed, with a way to read again", () => {
    const html = draw({ kind: "failed", retrying: false, retry: () => undefined });
    expect(html).toContain('role="alert"');
    expect(text(html)).toBe("Your tokens can't be read right now. Try again");
  });

  it("tells an empty wallet so in one line and offers every token", () => {
    const html = draw({ kind: "rows", tokens: [], more: 0, dust: 0 });
    expect(text(html)).toBe("This wallet holds no tokens yet. See all tokens");
    expect(html).toContain(`href="${TOKENS}"`);
  });

  it("tells a wallet of dust that nothing it holds is worth a dollar, and still counts what was not listed", () => {
    expect(text(draw({ kind: "rows", tokens: [], more: 0, dust: 3 }))).toBe(
      "This wallet holds only tokens worth under $1. See all tokens",
    );
    expect(text(draw({ kind: "rows", tokens: [], more: 12, dust: 0 }))).toContain(
      "12 more tokens are not listed.",
    );
  });

  it("opens a held token's page from its row, with what the wallet holds of it", () => {
    const html = draw({ kind: "rows", tokens: [WIF, MCAT], more: 0, dust: 0 });
    expect(html).toContain(`href="${mintPath(WIF.mint)}"`);
    expect(text(html)).toContain("dogwifhat WIF $1,240.15 held");
    expect(html.match(/class="lit tk-mine-tile"/g)).toHaveLength(2);
  });

  it("keeps a token with no price, dimmed, saying so where its value would be, with no link and no source named", () => {
    const html = draw({ kind: "rows", tokens: [WIF, MCAT], more: 0, dust: 0 });
    expect(html).not.toContain(mintPath(MCAT.mint));
    expect(html).toContain('aria-disabled="true"');
    expect(text(html)).toContain("MoonCat MCAT No price yet no Packs");
    expect(text(html)).not.toMatch(/CoinGecko/i);
  });

  it("says how many held tokens are past the list, and where to find one", () => {
    const html = draw({ kind: "rows", tokens: [WIF], more: 7, dust: 0 });
    expect(text(html)).toContain("7 more tokens are not listed. Find one by its name or mint");
    expect(html).toContain(`href="${HOME}"`);
    expect(text(draw({ kind: "rows", tokens: [WIF], more: 1, dust: 0 }))).toContain(
      "1 more token is not listed.",
    );
  });
});

it("never asks the wallet to sign on the Tokens page: a balance read is public", () => {
  for (const file of [
    "src/components/tokens/TokenScreens.tsx",
    "src/components/tokens/TokensView.tsx",
    "src/components/tokens/MyTokensView.tsx",
    "src/lib/data/myTokens.ts",
    "src/lib/data/tokenVerdicts.ts",
    "src/lib/tokenPack/held.ts",
  ])
    expect(readFileSync(file, "utf8"), file).not.toMatch(/signMessage|signIn|signTransaction/);
});
