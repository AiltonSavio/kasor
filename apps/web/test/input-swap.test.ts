import { address } from "@solana/kit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TokenVerdict, VerdictsReport } from "@/server/tokenVerdicts";
import type { SwapQuote } from "../src/lib/tokenSwap";

const swap = vi.hoisted(() => ({ quoteSwap: vi.fn(), swapTransaction: vi.fn() }));
vi.mock("../src/lib/tokenSwap", async (original) => ({
  ...(await original<typeof import("../src/lib/tokenSwap")>()),
  ...swap,
}));

import { listedTokens, pressedSwap, quoteInput } from "../src/lib/checkout/inputSwap";

const WALLET = address("AerjL6BnbiCGan4Ti74XLBP2wAm21AoTntwPPPbfiHTn");
const BRS = "BRSxQRUaGswjLs7ewcH7uXj3r7SgmfKSSLLXyCKHZtUo";
const token = (over: Partial<TokenVerdict> = {}): TokenVerdict => ({
  mint: BRS,
  symbol: "BRS",
  amount: "200000000",
  decimals: 6,
  valueUsd: 35,
  value: "$35.00",
  verdict: "can-pay",
  reason: "Worth $35.00.",
  spend: "146000000",
  ...over,
});
const report = (tokens: TokenVerdict[], over: Partial<VerdictsReport> = {}) =>
  ({
    wallet: WALLET,
    due: "25000000",
    usdcHeld: "0",
    short: "25000000",
    tokens,
    notListed: 0,
    incomplete: false,
    ...over,
  }) as VerdictsReport;
const quote = (over: Partial<SwapQuote> = {}): SwapQuote => ({
  mode: "ExactOut",
  spendMax: 146_466_000n,
  receiveMin: 25_000_000n,
  impact: 0.001,
  raw: {},
  ...over,
});
const built = { transaction: new Uint8Array([1]), lastValidBlockHeight: 9n };

beforeEach(() => {
  swap.quoteSwap.mockReset();
  swap.swapTransaction.mockReset().mockResolvedValue(built);
});

describe("the tokens a sheet lists", () => {
  it("keeps every token unless the page offers one", () => {
    const all = report([token(), token({ mint: "other" })]);
    expect(listedTokens(all)).toBe(all);
    expect(listedTokens(all, BRS).tokens.map((t) => t.mint)).toEqual([BRS]);
  });

  it("lists none when the wallet was read whole and does not hold the page's token", () => {
    expect(listedTokens(report([token({ mint: "other" })]), BRS).tokens).toEqual([]);
  });

  it("cannot say the wallet lacks the token when the wallet was not read whole", () => {
    expect(() => listedTokens(report([], { incomplete: true }), BRS)).toThrow("can't be read right now");
    expect(() => listedTokens(report([], { notListed: 2 }), BRS)).toThrow("can't be read right now");
  });
});

describe("a swap's quote", () => {
  it("is asked for the gap, from what the wallet holds and the list's estimate", () => {
    expect(quoteInput(report([token()]), token())).toEqual({
      inputMint: BRS,
      spendable: 200_000_000n,
      short: 25_000_000n,
      estimate: 146_000_000n,
    });
  });
});

describe("a press of the swap button", () => {
  it("builds the shown quote as it is when no checkout stands behind the sheet", async () => {
    const shown = { report: report([token()]), token: token(), quote: quote() };
    expect(await pressedSwap(shown, WALLET)).toEqual({ quote: shown.quote, ...built });
    expect(swap.quoteSwap).not.toHaveBeenCalled();
    expect(swap.swapTransaction).toHaveBeenCalledWith(shown.quote, WALLET);
  });

  it("checks the checkout, reads the tokens again and quotes again, in that order, before building", async () => {
    const order: string[] = [];
    const shown = { report: report([token()]), token: token(), quote: quote() };
    swap.quoteSwap.mockImplementation(async () => {
      order.push("quote");
      return quote();
    });
    await pressedSwap(shown, WALLET, {
      check: async (due, short) => void order.push(`check ${due} ${short}`),
      tokens: async () => {
        order.push("tokens");
        return report([token()]);
      },
    });
    expect(order).toEqual(["check 25000000 25000000", "tokens", "quote"]);
    expect(swap.swapTransaction).toHaveBeenCalledOnce();
  });

  it("builds nothing when the checkout refuses the payment", async () => {
    const shown = { report: report([token()]), token: token(), quote: quote() };
    const refused = pressedSwap(shown, WALLET, {
      check: async () => {
        throw new Error("The Pack or its terms changed. Review them before paying again.");
      },
      tokens: async () => report([token()]),
    });
    await expect(refused).rejects.toThrow("The Pack or its terms changed");
    expect(swap.quoteSwap).not.toHaveBeenCalled();
    expect(swap.swapTransaction).not.toHaveBeenCalled();
  });
});
