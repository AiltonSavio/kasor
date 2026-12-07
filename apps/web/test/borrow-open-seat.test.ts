import type { SeenStatus } from "@kasor/sdk";
import { describe, expect, it, vi } from "vitest";
import { TransactionExpired } from "../src/lib/chain";
import { newSplit } from "../src/lib/followUps/newSplit";

const PLAYER = "11111111111111111111111111111111";
const OPEN = { machine: "pokemon_25", question: "gen1", answer: 0 } as const;
const SPLIT = "EPUwTH2ZB1Tnr4uCnNtbMHztFyXbqBetvPzXian4pYmE";
const wallet = {
  name: "Demo",
  address: PLAYER,
  signTransaction: vi.fn(async () => new Uint8Array(70)),
} as never;
type Status = SeenStatus | undefined;

function deps(over: Record<string, unknown> = {}) {
  return {
    prepare: vi.fn(async () => ({
      transaction: "dHg=",
      lastValidBlockHeight: 200n,
      split: SPLIT,
      price: 10_470_000n,
    })),
    send: vi.fn(async () => "OpenSig"),
    status: vi.fn(async (): Promise<Status> => undefined),
    height: vi.fn(async () => 100n),
    ...over,
  } as {
    prepare: ReturnType<typeof vi.fn>;
    send: ReturnType<typeof vi.fn>;
    status: ReturnType<typeof vi.fn>;
    height: ReturnType<typeof vi.fn>;
  };
}
/** The adapter's own seam: a choice, and the try that failed before when there is one to carry. */
const run = (d: ReturnType<typeof deps>, seat: Record<string, unknown> = {}) =>
  newSplit({
    prepare: d.prepare,
    send: d.send,
    chain: { status: d.status, blockHeight: d.height },
  } as never).after?.({
    choice: { kind: "newSplit", principal: 10_470_000n, minDeadline: 0n, seat: OPEN, label: "Pokemon" },
    ref: { card: "C", loanNumber: 1n },
    reveal: {} as never,
    network: "devnet",
    wallet,
    progress: () => {},
    confirm: async () => true,
    current: () => true,
    carry: Object.keys(seat).length ? { ...OPEN, maxPrice: 10_470_000n, ...seat } : undefined,
  } as never);
const words = (out: unknown) => (out as { words: { line?: string; hint: string } }).words;
const attempt = { split: SPLIT, signature: "Sig1", lastValidBlockHeight: 200n };

describe("opening the split a Loan paid out for", () => {
  it("opens it at the price borrowed", async () => {
    const d = deps();
    expect(await run(d)).toEqual({ ok: true, placed: { split: SPLIT } });
    expect(d.send).toHaveBeenCalledOnce();
  });

  it("asks the server for the answer the Player picked, by its label as well as its place", async () => {
    const d = deps();
    await run(d, { label: "Rare: no count" });
    expect(d.prepare).toHaveBeenCalledWith(wallet, { ...OPEN, label: "Rare: no count" });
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
    expect(out).toMatchObject({ ok: false, again: { ...OPEN, maxPrice: 10_600_000n } });
    expect(words(out).hint).toMatch(/\$10\.60/);
  });

  it("remembers an open whose answer was lost by its signature, and does not open another", async () => {
    const d = deps({ send: vi.fn(async () => Promise.reject(new Error("RPC answered 502"))) });
    const out = await run(d);
    expect(out).toMatchObject({
      ok: false,
      again: { attempt: { split: SPLIT, lastValidBlockHeight: 200n, signature: expect.any(String) } },
    });
    expect(words(out).line).toMatch(/could not confirm/i);
  });

  it("settles a lost open by its own signature: confirmed, it is the split, and nothing is opened again", async () => {
    const d = deps({ status: vi.fn(async () => ({ status: "landed" })) });
    expect(await run(d, { attempt })).toEqual({ ok: true, placed: { split: SPLIT } });
    expect(d.status).toHaveBeenCalledWith("Sig1");
    expect(d.prepare).not.toHaveBeenCalled();
  });

  it("does not open afresh while the chain has seen the open without confirming it: it may still land", async () => {
    const d = deps({
      status: vi.fn(async () => ({ status: "unconfirmed" })),
    });
    expect(await run(d, { attempt })).toMatchObject({ ok: false, again: { attempt } });
    expect(d.prepare).not.toHaveBeenCalled();
  });

  it("opens afresh when the lost open failed on chain", async () => {
    const d = deps({
      status: vi.fn(async () => ({ status: "refused", err: { InstructionError: [0, "x"] } })),
    });
    expect(await run(d, { attempt })).toEqual({ ok: true, placed: { split: SPLIT } });
    expect(d.prepare).toHaveBeenCalledOnce();
  });

  it("waits while a lost open can still land, and opens afresh only once it is past its last block and still unseen", async () => {
    const waiting = deps({ height: vi.fn(async () => 150n) });
    expect(await run(waiting, { attempt })).toMatchObject({ ok: false, again: { attempt } });
    expect(waiting.prepare).not.toHaveBeenCalled();
    const expired = deps({ height: vi.fn(async () => 250n) });
    expect(await run(expired, { attempt })).toEqual({ ok: true, placed: { split: SPLIT } });
    expect(expired.status).toHaveBeenCalledTimes(2);
    expect(expired.prepare).toHaveBeenCalledOnce();
  });

  it("takes a lost open that shows up just as it expires as the split", async () => {
    const status = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce({ status: "landed" });
    const d = deps({ height: vi.fn(async () => 250n), status });
    expect(await run(d, { attempt })).toEqual({ ok: true, placed: { split: SPLIT } });
    expect(d.prepare).not.toHaveBeenCalled();
  });

  it("offers opening again, with nothing to settle, when the transaction cannot have landed", async () => {
    const d = deps({ send: vi.fn(async () => Promise.reject(new TransactionExpired())) });
    const out = await run(d);
    expect(out).toMatchObject({ ok: false, again: OPEN });
    expect(out).not.toMatchObject({ again: { attempt: expect.anything() } });
  });
});
