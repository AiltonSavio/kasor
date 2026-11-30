// Ticket 46: the borrow and the bet in one approval when the Attestor can bundle them, two approvals when it cannot, and never a
// bet bought twice.
import { describe, expect, it, vi } from "vitest";
import { ConfirmationUnknown } from "../src/lib/chain";
import { drawWithBet } from "../src/lib/pm/bundle";
import type { AttestResult } from "../src/server/attestor";

const TABLE = "9SNhC8YeUQsRB1tWnUDHkBu6hG4MjcuP7wPUZq5Y7NXp";
const pick = {
  market: "4x4LvrBgN4PWoXWqnmgtMZFSAb8SivsmnoN4S4godmFy",
  side: "yes" as const,
  minimum: 9_248_186,
};

const signed = (swap?: { table: string }): AttestResult => ({
  ok: true,
  transaction: swap ? "BUNDLE" : "PLAIN",
  blockhash: "h",
  lastValidBlockHeight: "100",
  draw: {} as never,
  ...(swap ? { swap } : {}),
});
const refusedWith = (reason: string): AttestResult => ({
  ok: false,
  kind: "refused",
  reason,
  message: reason,
});

function seams(answers: AttestResult[], options: { send?: (tx: string) => Promise<string> } = {}) {
  const asked: unknown[] = [];
  const deps = {
    ask: vi.fn(async (swap?: unknown) => {
      asked.push(swap);
      const next = answers.shift();
      if (!next) throw new Error("asked once too often");
      return next;
    }),
    check: vi.fn(async () => ({ ok: true as const })),
    send: vi.fn(options.send ?? (async (tx: string) => `sig-${tx}`)),
    borrowed: vi.fn(),
    remember: vi.fn(),
    buy: vi.fn(async () => ({ placed: true as const, signature: "sig-SWAP" })),
    approving: vi.fn(),
  };
  return { deps, asked };
}

describe("a borrow for a bet", () => {
  it("is one approval when the Attestor bundles the bet: the Loan's transaction is the bet's, and nothing is bought after", async () => {
    const { deps, asked } = seams([signed({ table: TABLE })]);
    const result = await drawWithBet(pick, deps);
    expect(result).toEqual({ kind: "bundled", signature: "sig-BUNDLE" });
    expect(asked).toEqual([{ market: pick.market, side: "yes", minOutput: "9248186" }]);
    expect(deps.check).toHaveBeenCalledWith("BUNDLE", { table: TABLE });
    expect(deps.send).toHaveBeenCalledTimes(1);
    expect(deps.buy).not.toHaveBeenCalled();
    expect(deps.borrowed).toHaveBeenCalledWith("sig-BUNDLE");
    expect(deps.remember).toHaveBeenCalledWith("sig-BUNDLE");
  });

  it.each(["swap-unavailable", "swap-too-large"])(
    "after %s, borrows plainly and then buys in a second approval",
    async (reason) => {
      const { deps, asked } = seams([refusedWith(reason), signed()]);
      const result = await drawWithBet(pick, deps);
      expect(asked).toEqual([{ market: pick.market, side: "yes", minOutput: "9248186" }, undefined]);
      expect(deps.check).toHaveBeenCalledWith("PLAIN", undefined);
      expect(deps.borrowed).toHaveBeenCalledWith("sig-PLAIN");
      expect(deps.buy).toHaveBeenCalledTimes(1);
      expect(result).toEqual({
        kind: "separate",
        signature: "sig-PLAIN",
        swap: { placed: true, signature: "sig-SWAP" },
      });
    },
  );

  it("stops at any other refusal, with nothing signed", async () => {
    const { deps } = seams([refusedWith("swap-market-closed")]);
    const result = await drawWithBet(pick, deps);
    expect(result).toMatchObject({ kind: "refused", attested: { reason: "swap-market-closed" } });
    expect(deps.send).not.toHaveBeenCalled();
    expect(deps.buy).not.toHaveBeenCalled();
  });

  it("refuses to sign a Draw without the bet when it asked for the bet (a server that dropped it)", async () => {
    const { deps } = seams([signed()]);
    await expect(drawWithBet(pick, deps)).rejects.toThrow(/bet/);
    expect(deps.check).not.toHaveBeenCalled();
    expect(deps.send).not.toHaveBeenCalled();
    expect(deps.buy).not.toHaveBeenCalled();
  });

  it("refuses to sign a bundle the browser's own check rejects", async () => {
    const { deps } = seams([signed({ table: TABLE })]);
    deps.check.mockResolvedValueOnce({
      ok: false,
      message: "The loan the server prepared places a different bet.",
    } as never);
    await expect(drawWithBet(pick, deps)).rejects.toThrow(/different bet/);
    expect(deps.send).not.toHaveBeenCalled();
  });

  it("keeps the position, unsigned, when the bundle's confirmation never came, and buys nothing more", async () => {
    const { deps } = seams([signed({ table: TABLE })], {
      send: async () => {
        throw new ConfirmationUnknown("sig-BUNDLE");
      },
    });
    await expect(drawWithBet(pick, deps)).rejects.toBeInstanceOf(ConfirmationUnknown);
    expect(deps.remember).toHaveBeenCalledWith(undefined);
    expect(deps.buy).not.toHaveBeenCalled();
  });

  it("keeps nothing when the chain refused the bundle: no Loan, no bet", async () => {
    const { deps } = seams([signed({ table: TABLE })], {
      send: async () => {
        throw new Error("SlippageExceeded");
      },
    });
    await expect(drawWithBet(pick, deps)).rejects.toThrow("SlippageExceeded");
    expect(deps.remember).not.toHaveBeenCalled();
    expect(deps.borrowed).not.toHaveBeenCalled();
  });
});
