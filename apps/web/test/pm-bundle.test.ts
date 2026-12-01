// Ticket 46: a borrow for a bet is one approval or nothing (Ailton, 2026-12-01: bundle only). The Draw and the swap land together,
// so a Loan never exists without its bet. What is kept about the bet says what the chain may hold: pending under its signature from
// the moment the wallet signed (saved before anything is sent), placed once confirmed, forgotten when the chain refused it.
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

function seams(
  answers: AttestResult[],
  options: { send?: () => Promise<void>; kept?: "kept" | "busy" | "unsaved" } = {},
) {
  const asked: unknown[] = [];
  const tracked: BetTrack[] = [];
  const deps = {
    ask: vi.fn(async (swap: unknown) => {
      asked.push(swap);
      const next = answers.shift();
      if (!next) throw new Error("asked once too often");
      return next;
    }),
    check: vi.fn(async () => ({ ok: true as const })),
    sign: vi.fn(async (tx: string) => ({ tx, signature: `sig-${tx}` })),
    send: vi.fn(async () => (options.send ?? (async () => {}))()),
    borrowed: vi.fn(),
    track: vi.fn((t: BetTrack) => {
      tracked.push(t);
      return options.kept ?? "kept";
    }),
    approving: vi.fn(),
  };
  return { deps, asked, tracked };
}
const PENDING = { pending: { signature: "sig-BUNDLE", lastValidBlockHeight: "100" } };

describe("a borrow for a bet", () => {
  it("is one approval: pending under its signature before it is sent, placed once confirmed", async () => {
    const { deps, asked, tracked } = seams([signed({ table: TABLE })]);
    expect(await drawWithBet(pick, deps)).toEqual({ kind: "bundled", signature: "sig-BUNDLE" });
    expect(asked).toEqual([{ market: pick.market, side: "yes", minOutput: "9248186" }]);
    expect(deps.check).toHaveBeenCalledWith("BUNDLE", TABLE);
    expect(deps.send).toHaveBeenCalledTimes(1);
    expect(deps.borrowed).toHaveBeenCalledWith("sig-BUNDLE");
    expect(tracked).toEqual([PENDING, { placed: "sig-BUNDLE" }]);
    expect(deps.track.mock.invocationCallOrder[0]).toBeLessThan(
      deps.send.mock.invocationCallOrder[0] as number,
    );
  });

  it.each(["swap-unavailable", "swap-too-large", "swap-market-closed", "paused"])(
    "borrows nothing after %s: the Attestor is asked once and nothing is signed",
    async (reason) => {
      const { deps, asked, tracked } = seams([refusedWith(reason)]);
      expect(await drawWithBet(pick, deps)).toMatchObject({ kind: "refused", attested: { reason } });
      expect(asked).toHaveLength(1);
      expect(deps.sign).not.toHaveBeenCalled();
      expect(tracked).toEqual([]);
    },
  );

  it("refuses to sign a Draw without the bet (a server that dropped it)", async () => {
    const { deps } = seams([signed()]);
    await expect(drawWithBet(pick, deps)).rejects.toThrow(/bet/);
    expect(deps.check).not.toHaveBeenCalled();
    expect(deps.sign).not.toHaveBeenCalled();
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

  it("sends nothing when this browser cannot save the pending bet", async () => {
    const { deps } = seams([signed({ table: TABLE })], { kept: "unsaved" });
    await expect(drawWithBet(pick, deps)).rejects.toThrow(/could not save/);
    expect(deps.send).not.toHaveBeenCalled();
  });

  it("sends nothing while another tab's borrow and bet for this Card is unresolved: only one can land", async () => {
    const { deps } = seams([signed({ table: TABLE })], { kept: "busy" });
    await expect(drawWithBet(pick, deps)).rejects.toThrow(/another tab|being confirmed/i);
    expect(deps.send).not.toHaveBeenCalled();
  });

  it("keeps the bundle pending when its confirmation never came, or our proxy answered 502", async () => {
    for (const failure of [
      new ConfirmationUnknown("sig-BUNDLE"),
      new SolanaError(SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, {
        headers: new Headers(),
        message: "Bad Gateway",
        statusCode: 502,
      }),
    ]) {
      const { deps, tracked } = seams([signed({ table: TABLE })], {
        send: async () => {
          throw failure;
        },
      });
      await expect(drawWithBet(pick, deps)).rejects.toBe(failure);
      expect(tracked).toEqual([PENDING]);
    }
  });

  it("forgets the bet when the chain refused the bundle: no Loan, no bet", async () => {
    const { deps, tracked } = seams([signed({ table: TABLE })], {
      send: async () => {
        throw new Error(ON_CHAIN_FAILURE);
      },
    });
    await expect(drawWithBet(pick, deps)).rejects.toThrow(ON_CHAIN_FAILURE);
    expect(tracked).toEqual([PENDING, { forget: true }]);
    expect(deps.borrowed).not.toHaveBeenCalled();
  });
});
