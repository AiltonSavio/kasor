import { address } from "@solana/kit";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TokenVerdict, VerdictsReport } from "@/server/tokenVerdicts";
import type { SwapQuote } from "../src/lib/tokenSwap";

const swap = vi.hoisted(() => ({ quoteSwap: vi.fn(), swapTransaction: vi.fn() }));
vi.mock("../src/lib/tokenSwap", async (original) => ({
  ...(await original<typeof import("../src/lib/tokenSwap")>()),
  ...swap,
}));

const one = vi.hoisted(() => ({ fitPackSwap: vi.fn() }));
vi.mock("../src/lib/packOneApproval", async (original) => ({
  ...(await original<typeof import("../src/lib/packOneApproval")>()),
  ...one,
}));

import { listedTokens, pressedSwap, quoteInput, signedSwapPays } from "../src/lib/checkout/inputSwap";
import { USDC_MINT } from "../src/lib/config";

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
  one.fitPackSwap.mockReset();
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
  const shown = () => ({ report: report([token()]), token: token(), quote: quote() });

  it("builds the shown quote as it is when no checkout stands behind the sheet", async () => {
    const sheet = shown();
    expect(await pressedSwap(sheet, WALLET)).toEqual({ step: "wallet", swap: built });
    expect(swap.quoteSwap).not.toHaveBeenCalled();
    expect(swap.swapTransaction).toHaveBeenCalledWith(sheet.quote, WALLET);
  });

  it("checks the checkout, reads the tokens again and quotes again, in that order, before building", async () => {
    const order: string[] = [];
    const fresh = quote({ spendMax: 147_000_000n });
    swap.quoteSwap.mockImplementation(async (input: { short: bigint }) => {
      order.push(`quote for ${input.short}`);
      return fresh;
    });
    const pressed = await pressedSwap(shown(), WALLET, {
      check: async (due) => {
        order.push(`check ${due}`);
        return 0n;
      },
      tokens: async () => {
        order.push("tokens");
        return report([token()]);
      },
    });
    expect(order).toEqual(["check 25000000", "tokens", "quote for 25000000"]);
    expect(swap.swapTransaction).toHaveBeenCalledWith(fresh, WALLET);
    expect(pressed).toEqual({ step: "wallet", swap: { ...built, receiveMin: fresh.receiveMin } });
  });

  it("shows a quote that spends over 3% more before any wallet is asked", async () => {
    const fresh = quote({ spendMax: 152_000_000n });
    swap.quoteSwap.mockResolvedValue(fresh);
    const pressed = await pressedSwap(shown(), WALLET, {
      check: async () => 0n,
      tokens: async () => report([token()]),
    });
    expect(pressed).toEqual({ step: "review", token: token(), quote: fresh });
    expect(swap.swapTransaction).not.toHaveBeenCalled();
  });

  it("builds nothing when the checkout refuses the payment", async () => {
    const refused = pressedSwap(shown(), WALLET, {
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

describe("a press where the sheet offered one approval", () => {
  const shown = () => ({ report: report([token()]), token: token(), quote: quote(), single: true });
  const behind = { check: async () => 0n, tokens: async () => report([token()]) };

  it("measures the fresh quote against the Pack's payment and builds no swap of its own", async () => {
    const fresh = quote({ spendMax: 147_000_000n });
    one.fitPackSwap.mockImplementation(
      async (_pack, quoteFor: (maxAccounts?: number) => Promise<SwapQuote>) => ({
        quote: await quoteFor(30),
        single: true,
      }),
    );
    swap.quoteSwap.mockResolvedValue(fresh);
    expect(await pressedSwap(shown(), WALLET, behind)).toEqual({ step: "single", quote: fresh });
    expect(one.fitPackSwap.mock.calls[0]?.[0]).toEqual({
      player: WALLET,
      mint: USDC_MINT,
      price: 25_000_000n,
    });
    expect(swap.quoteSwap).toHaveBeenCalledWith(
      expect.objectContaining({ short: 25_000_000n, maxAccounts: 30 }),
    );
    expect(swap.swapTransaction).not.toHaveBeenCalled();
  });

  it("is refused, to be picked again, when the fresh route no longer fits one transaction", async () => {
    one.fitPackSwap.mockResolvedValue({ quote: quote(), single: false });
    await expect(pressedSwap(shown(), WALLET, behind)).rejects.toThrow("no longer fits one approval");
    expect(swap.swapTransaction).not.toHaveBeenCalled();
  });

  it("says the route could not be read, not that it stopped fitting, when the swap could not be measured", async () => {
    one.fitPackSwap.mockResolvedValue({ quote: quote(), single: false, unread: true });
    await expect(pressedSwap(shown(), WALLET, behind)).rejects.toThrow("The swap's route could not be read");
  });

  it("shows a quote that spends over 3% more first, still as one approval", async () => {
    const fresh = quote({ spendMax: 152_000_000n });
    one.fitPackSwap.mockResolvedValue({ quote: fresh, single: true });
    expect(await pressedSwap(shown(), WALLET, behind)).toEqual({
      step: "review",
      token: token(),
      quote: fresh,
      single: true,
    });
  });

  it("is never one approval without a checkout behind the sheet", async () => {
    expect(await pressedSwap(shown(), WALLET)).toEqual({ step: "wallet", swap: built });
    expect(one.fitPackSwap).not.toHaveBeenCalled();
  });
});

describe("a swap the wallet has signed", () => {
  it("is sent only while the USDC held and the least it pays still cover the Pack", async () => {
    await expect(
      signedSwapPays(25_000_000n, { check: async () => 0n }, 25_000_000n),
    ).resolves.toBeUndefined();
    await expect(signedSwapPays(25_000_000n, { check: async () => 0n }, 24_000_000n)).rejects.toThrow();
  });
});
