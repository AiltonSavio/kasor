import { address } from "@solana/kit";
import { describe, expect, it, vi } from "vitest";
import { TransactionExpired } from "../src/lib/chain";
import { repayWithSwap } from "../src/lib/exits";
import type { OpenLoan } from "../src/lib/loans";
import { ON_CHAIN_FAILURE } from "../src/lib/rpcRetry";
import type { SwapQuote } from "../src/lib/tokenSwap";

// Ana repays 20.20 holding 8 USDC: one transaction holds the swap into the 12.20 she is short and the Repay.
const PLAYER = address("6YydC5X7HdL6rSEZ4SXD8cj3qTHL2QNtR51mYXRoSXdA");
const loan = {
  player: PLAYER,
  principal: 20_000_000n,
  fee: 200_000n,
  standard: "core",
} as unknown as OpenLoan;
const quote = {
  mode: "ExactOut",
  spendMax: 170_000_000n,
  receiveMin: 12_200_000n,
  impact: 0,
  raw: {},
} as SwapQuote;
const UNSIGNED = new Uint8Array([1]);
const SIGNED = new Uint8Array([2]);

function setup(send: () => Promise<string>) {
  const wallet = { name: "Seeker", address: PLAYER, signTransaction: vi.fn(async () => SIGNED) };
  const deps = { build: vi.fn(async () => UNSIGNED), send: vi.fn(send) };
  return { wallet, deps };
}

describe("repayWithSwap: the swap and the Repay as one approval (ticket 113)", () => {
  it("signs and sends one transaction, the swap and the Repay together, and answers its signature", async () => {
    const { wallet, deps } = setup(async () => "5ig");
    expect(await repayWithSwap(wallet, loan, quote, deps)).toBe("5ig");
    expect(deps.build).toHaveBeenCalledWith(loan, PLAYER, quote);
    expect(wallet.signTransaction).toHaveBeenCalledExactlyOnceWith(UNSIGNED);
    expect(deps.send).toHaveBeenCalledExactlyOnceWith(SIGNED);
  });

  it.each([
    ["fails on chain", new Error(ON_CHAIN_FAILURE)],
    ["expires unsent", new TransactionExpired()],
  ])(
    "repays nothing when the transaction %s: it says so and sends nothing else, no swap alone and no Repay alone",
    async (_, error) => {
      const { wallet, deps } = setup(async () => {
        throw error;
      });
      await expect(repayWithSwap(wallet, loan, quote, deps)).rejects.toBe(error);
      expect(wallet.signTransaction).toHaveBeenCalledOnce();
      expect(deps.send).toHaveBeenCalledOnce();
    },
  );

  it("asks the wallet nothing when the transaction can't be built", async () => {
    const { wallet, deps } = setup(async () => "never");
    deps.build.mockRejectedValueOnce(
      new Error("Its swap is too large to send with the Repay. Pick another token."),
    );
    await expect(repayWithSwap(wallet, loan, quote, deps)).rejects.toThrow("too large");
    expect(wallet.signTransaction).not.toHaveBeenCalled();
    expect(deps.send).not.toHaveBeenCalled();
  });
});
