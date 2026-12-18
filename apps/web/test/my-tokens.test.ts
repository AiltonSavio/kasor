import { describe, expect, it } from "vitest";
import { type HeldToken, MY_TOKENS_LIMITS, myTokens, NO_PRICE_REASON } from "@/lib/tokenPack/held";

const held = (symbol: string, valueUsd?: number): HeldToken => ({
  chain: "Solana",
  mint: `${symbol}-mint`,
  name: symbol,
  symbol,
  liquidityUsd: 0,
  listed: false,
  ...(valueUsd === undefined
    ? { supported: false, reason: NO_PRICE_REASON }
    : { supported: true, valueUsd, value: `$${valueUsd.toFixed(2)}` }),
});
const symbols = (rows: { tokens: HeldToken[] }) => rows.tokens.map((t) => t.symbol);

describe("the rows of My tokens", () => {
  // Ana holds $1,240 of WIF, $412 of BRS (its page is published), $86 of JUP and MCAT, which has no price.
  const ana = [held("JUP", 86.2), held("MCAT"), held("WIF", 1240.15), held("BRS", 412.6)];

  it("puts a token whose page is published first, then the most dollars held, and a token with no price last", () => {
    expect(symbols(myTokens(ana, new Set(["BRS-mint"])))).toEqual(["BRS", "WIF", "JUP", "MCAT"]);
  });

  it("orders by the dollars held alone when no page is published", () => {
    expect(symbols(myTokens(ana, new Set()))).toEqual(["WIF", "BRS", "JUP", "MCAT"]);
  });

  it("leaves out dust: a priced token worth under a dollar, unless its page is published", () => {
    const wallet = [
      held("DUST", 0.99),
      held("EDGE", MY_TOKENS_LIMITS.dustUsd),
      held("BRS", 0.4),
      held("MCAT"),
    ];
    expect(symbols(myTokens(wallet, new Set(["BRS-mint"])))).toEqual(["BRS", "EDGE", "MCAT"]);
    expect(myTokens(wallet, new Set())).toMatchObject({ more: 0, dust: 2 });
  });

  it("shows thirty rows at most and counts the rest", () => {
    const wallet = Array.from({ length: 37 }, (_, n) => held(`T${n}`, 100 - n));
    const rows = myTokens(wallet, new Set(["T36-mint"]));
    expect(rows.tokens).toHaveLength(30);
    expect(rows.more).toBe(7);
    expect(symbols(rows).slice(0, 3)).toEqual(["T36", "T0", "T1"]);
  });

  it("is empty for a wallet holding nothing", () => {
    expect(myTokens([], new Set())).toEqual({ tokens: [], more: 0, dust: 0 });
  });
});
