// After the Deposit the Attestor can refuse because the loan's terms moved since the ticket showed them: the Deadline would be
// earlier (`deadline-below-min`) or the fee higher (`fee-above-max`). The sentence used to say "Press Borrow again", a button
// that is not on the wait or on the deposited Card's screen, and running the borrow again with the terms already shown is
// refused the same way. So Continue opens the ticket again on terms read afresh, and the sentence says so.
import { beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({ reason: "deadline-below-min" }));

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
  requestAttestedDraw: vi.fn(async () => ({
    ok: false,
    kind: "refused",
    reason: hoisted.reason,
    message: "RAW",
  })),
}));

import { PLAIN } from "../src/lib/attestMessages";
import { SPEC_LIMITS } from "../src/lib/borrow";
import { type BorrowOutcome, canContinueAfter, continueAfter, runBorrow } from "../src/lib/borrowRun";

const CARD = "So11111111111111111111111111111111111111112";
const PLAYER = "11111111111111111111111111111111";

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
    resume: false,
    choice: { principal: 10_000_000n, minDeadline: 0n, market: "SOL", side: "long", leverage: 3 } as never,
    onProgress: () => {},
    ask: async () => ({ refused: false }),
    loadDeps: async () => ({ config: {} as never, lookupTables: {}, collection: PLAYER as never }),
    readCard: async () =>
      ({ standard: "core", borrowable: true, address: CARD, name: "Shanks", owner: PLAYER }) as never,
  }) as Promise<Extract<BorrowOutcome, { ok: false }>>;

beforeEach(() => {
  hoisted.reason = "deadline-below-min";
});

describe("terms that moved after the Deposit", () => {
  for (const reason of ["deadline-below-min", "fee-above-max"]) {
    it(`${reason}: the sentence names Continue and says it shows the new terms`, () => {
      expect(PLAIN[reason]).not.toMatch(/Borrow again/);
      expect(PLAIN[reason]).toMatch(/Press Continue to see the new/);
      expect(PLAIN[reason]).toMatch(/nothing was borrowed/);
    });

    it(`${reason}: Continue opens the ticket on new terms instead of running the shown ones again`, async () => {
      hoisted.reason = reason;
      const out = await run();
      expect(out).toMatchObject({ ok: false, deposited: true, termsChanged: true });
      expect(continueAfter(out)).toBe("new-terms");
      expect(canContinueAfter(out)).toBe(false);
    });
  }

  it("a refusal the same terms can pass later still runs the borrow again", async () => {
    hoisted.reason = "collector-crypt-busy";
    const out = await run();
    expect(continueAfter(out)).toBe("run-again");
    expect(canContinueAfter(out)).toBe(true);
  });

  it("a refusal that says the Card cannot be borrowed against offers no Continue", async () => {
    hoisted.reason = "no-buyback";
    expect(continueAfter(await run())).toBeUndefined();
  });
});
