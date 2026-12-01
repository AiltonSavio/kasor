// Ticket 77: a Borrow that pays for a Pack Split seat. The Attestor is asked for the Draw with the seat in the same
// transaction, the browser checks that Draw against the seat before the wallet signs, and the outcome names the split.
import { beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  sendError: undefined as Error | undefined,
  signError: undefined as Error | undefined,
  asked: [] as unknown[],
  checked: [] as unknown[],
  answer: { ok: true, transaction: "dHg=", lastValidBlockHeight: "100" } as Record<string, unknown>,
}));

vi.mock("../src/lib/txs", () => ({ deposit: vi.fn(async () => {}), custodyOf: vi.fn() }));
vi.mock("../src/lib/loans", () => ({
  fetchLoanForCard: vi.fn(async () => ({
    state: "deposited",
    player: "11111111111111111111111111111111",
    loanNumber: 7n,
  })),
}));
vi.mock("../src/lib/draw", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/draw")>()),
  requestCustodyQuote: vi.fn(async () => ({
    price: "150000000",
    expiresAt: Math.floor(Date.now() / 1000) + 600,
    quoteId: "1",
    destinationOwner: "x",
    memo: "",
    ed25519Instruction: { programId: "x", data: "" },
  })),
  requestAttestedDraw: vi.fn(async (input: unknown) => {
    hoisted.asked.push(input);
    return hoisted.answer;
  }),
  signDraw: vi.fn(async () => {
    if (hoisted.signError) throw hoisted.signError;
    return new Uint8Array([1]);
  }),
  sendDraw: vi.fn(async () => {
    if (hoisted.sendError) throw hoisted.sendError;
    return "BorrowSig";
  }),
}));
vi.mock("../src/lib/drawCheck", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/drawCheck")>()),
  checkDrawTransaction: vi.fn(async (_tx: unknown, shown: unknown) => {
    hoisted.checked.push(shown);
    return { ok: true };
  }),
}));
vi.mock("../src/lib/receipts", async (importActual) => ({
  ...(await importActual<typeof import("../src/lib/receipts")>()),
  saveLoanReceipt: vi.fn(),
}));

import { PLAIN } from "../src/lib/attestMessages";
import { SPEC_LIMITS } from "../src/lib/borrow";
import { type BorrowOutcome, continueAfter, runBorrow } from "../src/lib/borrowRun";
import { ConfirmationUnknown, NotSent, TransactionExpired } from "../src/lib/chain";

const CARD = "So11111111111111111111111111111111111111112";
const PLAYER = "11111111111111111111111111111111";
const SPLIT = "EPUwTH2ZB1Tnr4uCnNtbMHztFyXbqBetvPzXian4pYmE";

const run = () =>
  runBorrow({
    wallet: { name: "Demo wallet", address: PLAYER as never, signTransaction: vi.fn() } as never,
    limits: { limits: SPEC_LIMITS, source: "chain" },
    reveal: {
      card: { address: CARD, name: "Shanks", imageUrl: "", insuredValue: 150, rarity: "Common" },
      buyback: 150_000_000n,
      buybackEndsAt: new Date(Date.now() + 3 * 86_400_000),
      packType: "onepiece_25",
    } as never,
    resume: true,
    choice: { principal: 10_040_000n, minDeadline: 0n, seat: { split: SPLIT, answer: 0 } } as never,
    onProgress: () => {},
    ask: async () => ({ refused: false }),
    loadDeps: async () => ({ config: {} as never, lookupTables: {}, collection: PLAYER as never }),
    readCard: async () =>
      ({ standard: "core", borrowable: true, address: CARD, name: "Shanks", owner: PLAYER }) as never,
  }) as Promise<BorrowOutcome>;

beforeEach(() => {
  hoisted.asked.length = 0;
  hoisted.checked.length = 0;
  hoisted.answer = { ok: true, transaction: "dHg=", lastValidBlockHeight: "100" };
  hoisted.sendError = undefined;
  hoisted.signError = undefined;
});

describe("a Borrow that pays for a Pack Split seat", () => {
  it("asks for the Draw with the seat, checks it against the seat, and names the split it took", async () => {
    const out = await run();
    expect(hoisted.asked).toEqual([
      expect.objectContaining({ principal: 10_040_000n, split: { split: SPLIT, answer: 0 } }),
    ]);
    expect(hoisted.checked).toEqual([
      expect.objectContaining({ principal: 10_040_000n, split: { split: SPLIT, answer: 0 } }),
    ]);
    expect(out).toEqual({ ok: true, seat: SPLIT });
  });

  it("says plainly when the seat was taken first, and does not run the same seat again", async () => {
    hoisted.answer = { ok: false, kind: "refused", reason: "split-seat-taken", message: "RAW" };
    const out = await run();
    expect(out).toMatchObject({ ok: false, seatGone: true });
    expect((out as { message: string }).message).toContain(PLAIN["split-seat-taken"]);
    expect(PLAIN["split-seat-taken"]).toMatch(/nothing was borrowed/i);
    expect(continueAfter(out)).toBeUndefined();
  });

  it("says the seat went when the transaction failed as a whole, and does not run the same seat again", async () => {
    // the Draw and the join are one transaction: when it did not land, nothing was borrowed
    hoisted.sendError = new TransactionExpired();
    const out = await run();
    expect(out).toMatchObject({ ok: false, seatGone: true });
    expect((out as { message: string }).message).toMatch(/nothing was borrowed/i);
    expect(continueAfter(out)).toBeUndefined();
  });

  it("leaves a sent transaction whose answer was lost unconfirmed, for the chain to settle", async () => {
    hoisted.sendError = new ConfirmationUnknown("lost");
    const out = await run();
    expect(out).toMatchObject({ ok: false, unconfirmed: true });
  });

  it("leaves any other error after the send unconfirmed too: a proxy's 502 may follow a transaction that landed", async () => {
    hoisted.sendError = new Error("RPC answered 502");
    expect(await run()).toMatchObject({ ok: false, unconfirmed: true });
  });

  it("treats the wallet saying no as nothing sent: not a lost seat and not unconfirmed", async () => {
    hoisted.signError = new Error("User rejected the request.");
    const out = await run();
    expect(out).toMatchObject({ ok: false });
    expect(out).not.toMatchObject({ unconfirmed: true });
    expect(out).not.toMatchObject({ seatGone: true });
  });

  it("treats a failure before the send as nothing sent: try again, not unconfirmed", async () => {
    hoisted.sendError = new NotSent(new Error("RPC answered 502"));
    const out = await run();
    expect(out).toMatchObject({ ok: false });
    expect(out).not.toMatchObject({ unconfirmed: true });
    expect(out).not.toMatchObject({ seatGone: true });
  });
});
