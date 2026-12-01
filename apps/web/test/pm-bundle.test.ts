// Ticket 46: the borrow and the bet in one approval when the Attestor can bundle them, two approvals when it cannot, and never a
// bet bought twice. What is kept about the bet always says what the chain may hold: pending under its signature from the moment
// the wallet signed, placed once confirmed, forgotten when the chain refused it.

import { SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, SolanaError } from "@solana/kit";
import { describe, expect, it, vi } from "vitest";
import { ConfirmationUnknown } from "../src/lib/chain";
import { type BetTrack, drawWithBet } from "../src/lib/pm/bundle";
import { ON_CHAIN_FAILURE } from "../src/lib/rpcRetry";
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

function seams(answers: AttestResult[], options: { send?: (tx: string) => Promise<void> } = {}) {
  const asked: unknown[] = [];
  const tracked: BetTrack[] = [];
  const deps = {
    ask: vi.fn(async (swap?: unknown) => {
      asked.push(swap);
      const next = answers.shift();
      if (!next) throw new Error("asked once too often");
      return next;
    }),
    check: vi.fn(async () => ({ ok: true as const })),
    sign: vi.fn(async (tx: string) => ({ tx, signature: `sig-${tx}` })),
    send: vi.fn(async (signed: { tx: string }) => (options.send ?? (async () => {}))(signed.tx)),
    borrowed: vi.fn(),
    track: vi.fn((t: BetTrack) => tracked.push(t)),
    buy: vi.fn(async () => ({ placed: true as const, signature: "sig-SWAP" })),
    approving: vi.fn(),
  };
  return { deps, asked, tracked };
}

describe("a borrow for a bet", () => {
  it("is one approval when the Attestor bundles the bet: pending under its signature before it is sent, placed once confirmed", async () => {
    const { deps, asked, tracked } = seams([signed({ table: TABLE })]);
    const result = await drawWithBet(pick, deps);
    expect(result).toEqual({ kind: "bundled", signature: "sig-BUNDLE" });
    expect(asked).toEqual([{ market: pick.market, side: "yes", minOutput: "9248186" }]);
    expect(deps.check).toHaveBeenCalledWith("BUNDLE", { table: TABLE });
    expect(deps.send).toHaveBeenCalledTimes(1);
    expect(deps.buy).not.toHaveBeenCalled();
    expect(deps.borrowed).toHaveBeenCalledWith("sig-BUNDLE");
    expect(tracked).toEqual([
      { pending: { signature: "sig-BUNDLE", lastValidBlockHeight: "100", via: "bundle" } },
      { placed: "sig-BUNDLE" },
    ]);
    // kept before the send, so a page closed mid-send still knows which transaction to look for
    expect(deps.track.mock.invocationCallOrder[0]).toBeLessThan(
      deps.send.mock.invocationCallOrder[0] as number,
    );
  });

  it.each(["swap-unavailable", "swap-too-large"])(
    "after %s, borrows plainly, keeps the bet as not placed once the borrow confirms, then buys in a second approval",
    async (reason) => {
      const { deps, asked, tracked } = seams([refusedWith(reason), signed()]);
      const result = await drawWithBet(pick, deps);
      expect(asked).toEqual([{ market: pick.market, side: "yes", minOutput: "9248186" }, undefined]);
      expect(deps.check).toHaveBeenCalledWith("PLAIN", undefined);
      expect(deps.borrowed).toHaveBeenCalledWith("sig-PLAIN");
      expect(deps.buy).toHaveBeenCalledTimes(1);
      expect(tracked).toEqual([
        { pending: { signature: "sig-PLAIN", lastValidBlockHeight: "100", via: "borrow" } },
        { unplaced: true },
      ]);
      expect(result).toEqual({
        kind: "separate",
        signature: "sig-PLAIN",
        swap: { placed: true, signature: "sig-SWAP" },
      });
    },
  );

  it("stops at any other refusal, with nothing signed or kept", async () => {
    const { deps, tracked } = seams([refusedWith("swap-market-closed")]);
    const result = await drawWithBet(pick, deps);
    expect(result).toMatchObject({ kind: "refused", attested: { reason: "swap-market-closed" } });
    expect(deps.sign).not.toHaveBeenCalled();
    expect(deps.buy).not.toHaveBeenCalled();
    expect(tracked).toEqual([]);
  });

  it("refuses to sign a Draw without the bet when it asked for the bet (a server that dropped it)", async () => {
    const { deps } = seams([signed()]);
    await expect(drawWithBet(pick, deps)).rejects.toThrow(/bet/);
    expect(deps.check).not.toHaveBeenCalled();
    expect(deps.sign).not.toHaveBeenCalled();
    expect(deps.buy).not.toHaveBeenCalled();
  });

  it("refuses to sign a bundle the browser's own check rejects", async () => {
    const { deps } = seams([signed({ table: TABLE })]);
    deps.check.mockResolvedValueOnce({
      ok: false,
      message: "The loan the server prepared places a different bet.",
    } as never);
    await expect(drawWithBet(pick, deps)).rejects.toThrow(/different bet/);
    expect(deps.sign).not.toHaveBeenCalled();
  });

  it("keeps the bundle pending when its confirmation never came, and buys nothing more", async () => {
    const { deps, tracked } = seams([signed({ table: TABLE })], {
      send: async () => {
        throw new ConfirmationUnknown("sig-BUNDLE");
      },
    });
    await expect(drawWithBet(pick, deps)).rejects.toBeInstanceOf(ConfirmationUnknown);
    expect(tracked).toEqual([
      { pending: { signature: "sig-BUNDLE", lastValidBlockHeight: "100", via: "bundle" } },
    ]);
    expect(deps.buy).not.toHaveBeenCalled();
  });

  it("forgets the bet when the chain refused the bundle: no Loan, no bet", async () => {
    const { deps, tracked } = seams([signed({ table: TABLE })], {
      send: async () => {
        throw new Error(ON_CHAIN_FAILURE);
      },
    });
    await expect(drawWithBet(pick, deps)).rejects.toThrow(ON_CHAIN_FAILURE);
    expect(tracked.at(-1)).toEqual({ forget: true });
    expect(deps.borrowed).not.toHaveBeenCalled();
  });

  it("keeps the bundle pending after a gateway 502: the transaction may have gone upstream", async () => {
    const { deps, tracked } = seams([signed({ table: TABLE })], {
      send: async () => {
        throw new SolanaError(SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, {
          headers: new Headers(),
          message: "Bad Gateway",
          statusCode: 502,
        });
      },
    });
    await expect(drawWithBet(pick, deps)).rejects.toThrow();
    expect(tracked).toEqual([
      { pending: { signature: "sig-BUNDLE", lastValidBlockHeight: "100", via: "bundle" } },
    ]);
  });

  it("keeps a plain Draw pending when its answer was lost, so the Card can offer the bet once it confirms", async () => {
    const { deps, tracked } = seams([refusedWith("swap-unavailable"), signed()], {
      send: async () => {
        throw new ConfirmationUnknown("sig-PLAIN");
      },
    });
    await expect(drawWithBet(pick, deps)).rejects.toBeInstanceOf(ConfirmationUnknown);
    expect(tracked).toEqual([
      { pending: { signature: "sig-PLAIN", lastValidBlockHeight: "100", via: "borrow" } },
    ]);
    expect(deps.buy).not.toHaveBeenCalled();
  });
});
