// Ticket 77: after a Loan paid out to the wallet for a new split, the wallet opens the split (the second approval). The Player
// never pays more than the Loan borrowed without seeing it, and never pays for two splits: an open whose answer was lost is
// settled from the chain before another is offered.
import { describe, expect, it, vi } from "vitest";
import { openBorrowedSeat } from "../src/lib/borrowRun";
import { TransactionExpired } from "../src/lib/chain";

const PLAYER = "11111111111111111111111111111111";
const OPEN = { machine: "pokemon_25", question: "gen1", answer: 0 } as const;
const SPLIT = "EPUwTH2ZB1Tnr4uCnNtbMHztFyXbqBetvPzXian4pYmE";
const wallet = {
  name: "Demo",
  address: PLAYER,
  signTransaction: vi.fn(async () => new Uint8Array([1])),
} as never;

function deps(over: Partial<Parameters<typeof openBorrowedSeat>[0]["deps"]> = {}) {
  return {
    prepare: vi.fn(async () => ({
      transaction: "dHg=",
      lastValidBlockHeight: 200n,
      split: SPLIT,
      price: 10_470_000n,
    })),
    send: vi.fn(async () => "OpenSig"),
    readSplit: vi.fn(async () => undefined),
    height: vi.fn(async () => 100n),
    ...over,
  };
}
const run = (d: ReturnType<typeof deps>, seat: Record<string, unknown> = {}) =>
  openBorrowedSeat({
    wallet,
    open: { ...OPEN, maxPrice: 10_470_000n, ...seat },
    onProgress: () => {},
    deps: d,
  } as never);

describe("opening the split a Loan paid out for", () => {
  it("opens it at the price borrowed", async () => {
    const d = deps();
    expect(await run(d)).toEqual({ ok: true, seat: SPLIT });
    expect(d.send).toHaveBeenCalledOnce();
  });

  it("never asks the wallet for more than was borrowed: a dearer seat is shown, and opening again accepts it", async () => {
    const d = deps({
      prepare: vi.fn(async () => ({
        transaction: "dHg=",
        lastValidBlockHeight: 200n,
        split: SPLIT,
        price: 10_600_000n,
      })),
    });
    const out = await run(d);
    expect(d.send).not.toHaveBeenCalled();
    expect(out).toMatchObject({ ok: true, retrySeat: { ...OPEN, maxPrice: 10_600_000n } });
    expect((out as { betFailed: string }).betFailed).toMatch(/\$10\.60/);
  });

  it("remembers an open whose answer was lost, and does not open another", async () => {
    const d = deps({ send: vi.fn(async () => Promise.reject(new Error("RPC answered 502"))) });
    const out = await run(d);
    expect(out).toMatchObject({
      ok: true,
      retrySeat: { attempt: { split: SPLIT, lastValidBlockHeight: 200n } },
    });
    expect((out as { betFailed: string }).betFailed).toMatch(/could not confirm/i);
  });

  it("settles a lost open from the chain first: the split is there", async () => {
    const d = deps({ readSplit: vi.fn(async () => ({ address: SPLIT }) as never) });
    expect(await run(d, { attempt: { split: SPLIT, lastValidBlockHeight: 200n } })).toEqual({
      ok: true,
      seat: SPLIT,
    });
    expect(d.prepare).not.toHaveBeenCalled();
  });

  it("waits while a lost open can still land, and opens afresh once it cannot", async () => {
    const attempt = { split: SPLIT, lastValidBlockHeight: 200n };
    const waiting = deps({ height: vi.fn(async () => 150n) });
    expect(await run(waiting, { attempt })).toMatchObject({ ok: true, retrySeat: { attempt } });
    expect(waiting.prepare).not.toHaveBeenCalled();
    const expired = deps({ height: vi.fn(async () => 250n) });
    expect(await run(expired, { attempt })).toEqual({ ok: true, seat: SPLIT });
    expect(expired.prepare).toHaveBeenCalledOnce();
  });

  it("offers opening again, with nothing to settle, when the transaction cannot have landed", async () => {
    const d = deps({ send: vi.fn(async () => Promise.reject(new TransactionExpired())) });
    const out = await run(d);
    expect(out).toMatchObject({ ok: true, retrySeat: OPEN });
    expect(out).not.toMatchObject({ retrySeat: { attempt: expect.anything() } });
  });
});
