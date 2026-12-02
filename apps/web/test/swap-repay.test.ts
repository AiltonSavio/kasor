import { address, type Instruction } from "@solana/kit";
import { describe, expect, it, vi } from "vitest";
import {
  computeUnitLimit,
  fitSwapRepay,
  mergeComputeBudget,
  REPAY_UNITS_WITHOUT_LIMIT,
  SWAP_REPAY_CAPS,
} from "../src/lib/swapRepay";
import { type SwapInstructions, type SwapQuote, SwapRefused } from "../src/lib/tokenSwap";
import { TransactionTooLarge } from "../src/lib/txs";

const BUDGET = "ComputeBudget111111111111111111111111111111";
const ix = (program: string, tag = 1): Instruction => ({
  programAddress: address(program),
  accounts: [],
  data: new Uint8Array([tag]),
});
const SWAP = ix("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");
const REPAY = ix("DApmD54mytd2rJ8G3Yj9bBj8fw14Acqp1NMq11BwjfTh");
const swap = (computeUnits: number, unitPrice = 1_000n): SwapInstructions => ({
  instructions: [SWAP],
  computeUnits,
  unitPrice,
  tables: [],
});
/** The units a SetComputeUnitLimit instruction (tag 2, u32 little-endian) sets. */
const limitOf = (i: Instruction) => {
  const data = i.data ?? new Uint8Array(5);
  return new DataView(data.buffer, data.byteOffset + 1, 4).getUint32(0, true);
};
const budgetIxs = (list: Instruction[]) => list.filter((i) => i.programAddress === BUDGET);

describe("compute budget instructions", () => {
  it("SetComputeUnitLimit is tag 2 and the units as a little-endian u32, with no accounts", () => {
    expect(computeUnitLimit(400_000)).toEqual({
      programAddress: BUDGET,
      accounts: [],
      data: new Uint8Array([2, 0x80, 0x1a, 0x06, 0x00]),
    });
  });
});

describe("mergeComputeBudget: one limit and one price for the swap and the Repay together", () => {
  it("for a Core Card, whose Repay sets no limit: the swap's units and the Repay's allowance, then the swap, then the Repay", () => {
    const out = mergeComputeBudget(swap(147_000), [REPAY]);
    const [limit, price, ...rest] = out;
    expect(limitOf(limit as Instruction)).toBe(147_000 + REPAY_UNITS_WITHOUT_LIMIT);
    expect(price?.data?.[0]).toBe(3);
    expect(rest).toEqual([SWAP, REPAY]);
  });

  it("for a pNFT or legacy Card, whose Repay sets its own limit: that limit is added once, and the Repay's own is dropped", () => {
    const own = computeUnitLimit(400_000);
    const out = mergeComputeBudget(swap(150_000), [own, REPAY]);
    expect(
      budgetIxs(out)
        .filter((i) => i.data?.[0] === 2)
        .map(limitOf),
    ).toEqual([550_000]);
    expect(out.slice(-2)).toEqual([SWAP, REPAY]);
  });

  it("lowers the swap's price so the whole transaction's priority fee stays within what Jupiter set for the swap alone", () => {
    // Jupiter priced 1,000 micro-lamports a unit for its own 150,000 units: 150 lamports of priority fee in all
    const out = mergeComputeBudget(swap(150_000, 1_000n), [computeUnitLimit(400_000)]);
    const price = out.find((i) => i.data?.[0] === 3);
    const micro = new DataView(
      price?.data?.buffer ?? new ArrayBuffer(9),
      (price?.data?.byteOffset ?? 0) + 1,
      8,
    ).getBigUint64(0, true);
    // 150,000 × 1,000 = 150,000,000 micro-lamports; spread over 550,000 units: 272 a unit, rounded down
    expect(micro).toBe(272n);
    expect(micro * 550_000n).toBeLessThanOrEqual(150_000n * 1_000n);
  });

  it("never asks for more than the 1,400,000 units a transaction may use, and sets no price when the swap set none", () => {
    const out = mergeComputeBudget(swap(1_300_000, 0n), [REPAY]);
    expect(limitOf(out[0] as Instruction)).toBe(1_400_000);
    expect(budgetIxs(out)).toHaveLength(1);
  });
});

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
});
