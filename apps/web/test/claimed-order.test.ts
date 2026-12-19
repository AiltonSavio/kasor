import { describe, expect, it } from "vitest";
import { type ClaimedToken, claimedOrder, tokensPage } from "@/lib/tokenPack/claimed";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 17);
const token = (symbol: string, t: Partial<ClaimedToken>): ClaimedToken => ({
  mint: `${symbol}-mint`,
  name: symbol,
  symbol,
  claimed: true,
  packs: 0,
  recentPacks: 0,
  volume: "0",
  ...t,
});
// WIF has sold the most Packs ever, CWIF the most this week; BONK was claimed today and sold nothing; OLD was published
// before Kasor kept the claim time.
const WIF = token("WIF", { packs: 214, recentPacks: 3, volume: "10700000000", claimedAt: NOW - 2 * DAY });
const CWIF = token("CWIF", { packs: 61, recentPacks: 22, volume: "3050000000", claimedAt: NOW - DAY });
const BONK = token("BONK", { claimedAt: NOW });
const OLD = token("OLD", { packs: 5, recentPacks: 0, volume: "250000000" });
const all = [BONK, OLD, WIF, CWIF];
// Two of Solana's largest tokens, on Kasor with neither a page nor a Pack.
const TRUMP = token("TRUMP", { claimed: false, marketCapUsd: 1_900_000_000 });
const PENGU = token("PENGU", { claimed: false, marketCapUsd: 600_000_000 });
const symbols = (tokens: ClaimedToken[]) => tokens.map((t) => t.symbol);

describe("the claimed tokens' order", () => {
  it("puts the most ripped this week first, then the most ripped ever", () => {
    expect(symbols(claimedOrder(all, "hot"))).toEqual(["CWIF", "WIF", "OLD", "BONK"]);
  });
  it("puts the newest claim first, and a page with no claim time last", () => {
    expect(symbols(claimedOrder(all, "new"))).toEqual(["BONK", "CWIF", "WIF", "OLD"]);
  });
  it("puts the most volume first, counted in whole USDC base units", () => {
    expect(symbols(claimedOrder([OLD, CWIF, BONK, WIF], "volume"))).toEqual(["WIF", "CWIF", "OLD", "BONK"]);
  });
  it("leaves the list it was given as it was", () => {
    claimedOrder(all, "hot");
    expect(symbols(all)).toEqual(["BONK", "OLD", "WIF", "CWIF"]);
  });
});

describe("tokens with nothing on Kasor yet", () => {
  it("sort by market cap after packs or volume, with a claimed token with no market cap after them", () => {
    expect(symbols(claimedOrder([PENGU, ...all, TRUMP], "hot"))).toEqual([
      "CWIF",
      "WIF",
      "OLD",
      "TRUMP",
      "PENGU",
      "BONK",
    ]);
    expect(symbols(claimedOrder([PENGU, ...all, TRUMP], "volume"))).toEqual([
      "WIF",
      "CWIF",
      "OLD",
      "TRUMP",
      "PENGU",
      "BONK",
    ]);
    expect(symbols(claimedOrder([PENGU, ...all, TRUMP], "new"))).toEqual([
      "BONK",
      "CWIF",
      "WIF",
      "OLD",
      "TRUMP",
      "PENGU",
    ]);
  });

  it("ranks a claimed page with zero packs and no market cap below an unclaimed large token on Hot 7d and Volume, while packs sold still lead", () => {
    const GREED = token("GREED", { claimed: true, packs: 0, recentPacks: 0, volume: "0", claimedAt: NOW });
    expect(symbols(claimedOrder([GREED, PENGU, TRUMP], "hot"))).toEqual(["TRUMP", "PENGU", "GREED"]);
    expect(symbols(claimedOrder([GREED, PENGU, TRUMP], "volume"))).toEqual(["TRUMP", "PENGU", "GREED"]);
    expect(symbols(claimedOrder([GREED, PENGU, TRUMP, WIF], "hot"))).toEqual([
      "WIF",
      "TRUMP",
      "PENGU",
      "GREED",
    ]);
    expect(symbols(claimedOrder([GREED, PENGU, TRUMP, WIF], "volume"))).toEqual([
      "WIF",
      "TRUMP",
      "PENGU",
      "GREED",
    ]);
  });
});

describe("a page of tokens", () => {
  const many = Array.from({ length: 26 }, (_, n) => token(`T${n}`, {}));
  it("holds twelve, numbered from where it starts, and says how many pages there are", () => {
    const second = tokensPage(many, 2);
    expect(second.pages).toBe(3);
    expect(second.page).toBe(2);
    expect(second.tokens.map((t) => [t.rank, t.symbol])).toEqual(
      Array.from({ length: 12 }, (_, n) => [13 + n, `T${12 + n}`]),
    );
    expect(tokensPage(many, 3).tokens).toHaveLength(2);
  });
  it("turns a page past the end, or no page at all, into the nearest one there is", () => {
    expect(tokensPage(many, 9).page).toBe(3);
    expect(tokensPage(many, 0).page).toBe(1);
    expect(tokensPage(many, Number.NaN).page).toBe(1);
    expect(tokensPage([], 1)).toEqual({ page: 1, pages: 1, tokens: [] });
  });
});
