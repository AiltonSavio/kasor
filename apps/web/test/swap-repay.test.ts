import { describe, expect, it, vi } from "vitest";
import { fitSwapRepay, SWAP_REPAY_CAPS } from "../src/lib/swapRepay";
import { type SwapQuote, SwapRefused } from "../src/lib/tokenSwap";
import { TransactionTooLarge } from "../src/lib/txs";

describe("fitSwapRepay: a route small enough to send with the Repay in one transaction", () => {
  const quoteAt = (cap: number) =>
    ({ mode: "ExactIn", spendMax: BigInt(cap), receiveMin: 1n, impact: 0, raw: { cap } }) as SwapQuote;
  const bytes = new Uint8Array(900);

  it("keeps the widest route that fits", async () => {
    const quote = vi.fn(async (cap: number) => quoteAt(cap));
    const build = vi.fn(async () => bytes);
    expect(await fitSwapRepay({ quote, build })).toEqual({ quote: quoteAt(40), bytes });
    expect(quote.mock.calls.map(([c]) => c)).toEqual([40]);
    expect(SWAP_REPAY_CAPS).toEqual([40, 30, 24]);
  });

  it("asks again with fewer accounts while the transaction is too large", async () => {
    const quote = vi.fn(async (cap: number) => quoteAt(cap));
    const build = vi.fn(async (q: SwapQuote) => {
      if ((q.raw as { cap: number }).cap > 24) throw new TransactionTooLarge();
      return bytes;
    });
    expect((await fitSwapRepay({ quote, build })).quote).toEqual(quoteAt(24));
    expect(quote.mock.calls.map(([c]) => c)).toEqual([40, 30, 24]);
  });

  it("says so when no route fits beside the Repay", async () => {
    const build = vi.fn(async () => {
      throw new TransactionTooLarge();
    });
    await expect(fitSwapRepay({ quote: async (c) => quoteAt(c), build })).rejects.toThrow(
      new SwapRefused("Its swap is too large to send with the Repay. Pick another token."),
    );
  });

  it("passes on why the token can't be quoted at all", async () => {
    const quote = async () => {
      throw new SwapRefused("No swap route can sell it for USDC right now.");
    };
    await expect(fitSwapRepay({ quote, build: async () => bytes })).rejects.toThrow(
      "No swap route can sell it for USDC right now.",
    );
  });

  it("after a route too large, a narrower one with no route at all reads as too large", async () => {
    const quote = vi.fn(async (cap: number) => {
      if (cap < 40) throw new SwapRefused("No swap route can sell it for USDC right now.");
      return quoteAt(cap);
    });
    const build = async () => {
      throw new TransactionTooLarge();
    };
    await expect(fitSwapRepay({ quote, build })).rejects.toThrow(
      "Its swap is too large to send with the Repay.",
    );
  });

  it("says why our lookup table could not be loaded when no route fits without it", async () => {
    const unreadable = new Error("We could not read what this network needs to send that transaction.");
    const quote = vi.fn(async (cap: number) => quoteAt(cap));
    const build = vi.fn(async () => {
      throw new TransactionTooLarge(unreadable);
    });
    const error = await fitSwapRepay({ quote, build }).catch((e) => e);
    expect(error).toBeInstanceOf(SwapRefused);
    expect(error.message).toBe(unreadable.message);
    expect(quote.mock.calls.map(([c]) => c)).toEqual([...SWAP_REPAY_CAPS]);
  });
});
