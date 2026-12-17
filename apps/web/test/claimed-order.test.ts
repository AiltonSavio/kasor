import { describe, expect, it } from "vitest";
import { type ClaimedToken, claimedLayout, claimedOrder } from "@/lib/tokenPack/claimed";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 17);
const token = (symbol: string, t: Partial<ClaimedToken>): ClaimedToken => ({
  mint: `${symbol}-mint`,
  name: symbol,
  symbol,
  packs: 0,
  recentPacks: 0,
  volume: "0",
  earned: "0",
  ...t,
});
// WIF has sold the most Packs ever, CWIF the most this week; BONK was claimed today and sold nothing; OLD was published
// before Kasor kept the claim time.
const WIF = token("WIF", { packs: 214, recentPacks: 3, volume: "10700000000", claimedAt: NOW - 2 * DAY });
const CWIF = token("CWIF", { packs: 61, recentPacks: 22, volume: "3050000000", claimedAt: NOW - DAY });
const BONK = token("BONK", { claimedAt: NOW });
const OLD = token("OLD", { packs: 5, recentPacks: 0, volume: "250000000" });
const all = [BONK, OLD, WIF, CWIF];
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

describe("the claimed tokens' layout", () => {
  it("draws cards under ten tokens, so a short list never looks empty, and a table from ten", () => {
    expect(claimedLayout(9)).toBe("cards");
    expect(claimedLayout(10)).toBe("table");
  });
});
