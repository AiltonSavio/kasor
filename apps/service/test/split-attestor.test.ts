// Ticket 77: a Draw that pays for a Pack Split seat. The Attestor co-signs the Draw with the Player's join_split after it, so
// the Player approves once; a seat that is not there to take is refused before anything is signed, with nothing borrowed.
import {
  CARD_MARGIN_PROGRAM_ADDRESS,
  type ExpectedDraw,
  getPackSplitEncoder,
  SplitState,
  verifyDrawTransaction,
} from "@card-margin/sdk";
import {
  type Address,
  generateKeyPairSigner,
  getBase64Encoder,
  getTransactionDecoder,
  verifySignature,
} from "@solana/kit";
import { describe, expect, it } from "vitest";
import { type AttestDeps, type AttestOutcome, type AttestRequest, attestDraw } from "../src/attestor";
import type { RawAccount } from "../src/chain";
import { expectedQuote, parseQuote } from "../src/quote";
import { decodeV0Message } from "../src/transaction";
import {
  CARD,
  COLLECTION,
  fakeCc,
  fakeChain,
  lookupTableFor,
  NOW,
  OPEN_GATES,
  POLICY,
  REAL_PRICE,
  REAL_QUOTE,
  REAL_WINDOW_END,
  USDC,
  USDC_MINT,
  world,
} from "./support";

const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
const ED25519 = "Ed25519SigVerify111111111111111111111111111";
const DEFAULT = "11111111111111111111111111111111" as Address;
const PRICE = 20n * USDC;

type SplitFields = {
  state: SplitState;
  joinDeadline: bigint;
  holder: Address;
  price: bigint;
  owner: Address;
};

/** A `PackSplit` account as the program stores it: answer 0 held by someone, answer 1 free at `price`. */
async function splitAccount(at: Address, fields: Partial<SplitFields> = {}): Promise<RawAccount> {
  const someone = (await generateKeyPairSigner()).address;
  const answer = (price: bigint, holder: Address) => ({ price, holder, refunded: false });
  const data = new Uint8Array(
    getPackSplitEncoder().encode({
      version: 1,
      bump: 255,
      splitId: 9n,
      opener: someone,
      machine: new Uint8Array(32),
      buybackBps: 8_500,
      question: new Uint8Array(32),
      questionKind: 0,
      bounds: [0n, 0n, 0n, 0n, 0n, 0n],
      pot: 45n * USDC,
      answerCount: 2,
      answers: [
        answer(25n * USDC, someone),
        answer(fields.price ?? PRICE, fields.holder ?? DEFAULT),
        ...Array.from({ length: 4 }, () => answer(0n, DEFAULT)),
      ],
      server: someone,
      ccTreasury: someone,
      ccFeePayer: someone,
      buySecs: 600n,
      decideSecs: 86_400n,
      joinDeadline: fields.joinDeadline ?? NOW + 1_200n,
      buyDeadline: 0n,
      decideDeadline: 0n,
      state: fields.state ?? SplitState.Open,
      memo: new Uint8Array(44),
      card: DEFAULT,
      trueAnswer: 0,
    }),
  );
  return { address: at, owner: fields.owner ?? CARD_MARGIN_PROGRAM_ADDRESS, data };
}

async function setup(fields: Partial<SplitFields> | null = {}) {
  const w = await world();
  let signs = 0;
  const attestor = {
    ...w.attestor,
    signTransactions: async (...args: Parameters<typeof w.attestor.signTransactions>) => {
      signs++;
      return w.attestor.signTransactions(...args);
    },
  };
  const split = (await generateKeyPairSigner()).address;
  if (fields) w.state.accounts.set(split, await splitAccount(split, fields));
  const drawTables = await lookupTableFor();
  const deps: AttestDeps = {
    attestor,
    chain: fakeChain(w.state),
    cc: fakeCc({ kind: "window", windowEnd: REAL_WINDOW_END, price: REAL_PRICE }),
    now: () => NOW,
    lookupTables: drawTables,
    ...OPEN_GATES,
  };
  const request: AttestRequest = {
    card: CARD,
    player: w.player.address,
    principal: PRICE.toString(),
    termsVersion: 3,
    maxFee: "200000",
    minDeadline: (NOW + 900n).toString(),
    quote: REAL_QUOTE,
    split: { split, answer: 1 },
  };
  const parsed = parseQuote(REAL_QUOTE);
  if ("error" in parsed) throw new Error(parsed.error);
  const expected: ExpectedDraw = {
    player: w.player.address,
    attestor: w.attestor.address,
    card: CARD,
    collection: COLLECTION,
    ccPolicy: POLICY,
    usdcMint: USDC_MINT,
    principal: PRICE,
    expectedLoanNumber: 2n,
    termsVersion: 3,
    maxFee: 200_000n,
    minDeadline: NOW + 900n,
    windowEnd: REAL_WINDOW_END,
    quote: expectedQuote(parsed.quote),
    lookupTables: drawTables,
    split: { split, answer: 1 },
  };
  return { ...w, deps, request, expected, split, signs: () => signs };
}

function refusedUnsigned(outcome: AttestOutcome, reason: string, signs: number) {
  expect(outcome).toMatchObject({ ok: false, kind: "refused", reason });
  expect(signs).toBe(0);
}

describe("a Draw that pays for a Pack Split seat", () => {
  it("is signed with the Player's join after it, and the browser's own check accepts it", async () => {
    const t = await setup();
    const outcome = await attestDraw(t.request, t.deps);
    if (!outcome.ok) throw new Error(`refused: ${outcome.reason}: ${outcome.message}`);
    const tx = getTransactionDecoder().decode(new Uint8Array(getBase64Encoder().encode(outcome.transaction)));
    const message = decodeV0Message(tx.messageBytes);
    expect(message.instructions.map((i) => message.staticAccounts[i.programAddressIndex])).toEqual([
      COMPUTE_BUDGET,
      ED25519,
      CARD_MARGIN_PROGRAM_ADDRESS,
      CARD_MARGIN_PROGRAM_ADDRESS,
    ]);
    expect(await verifyDrawTransaction(tx, t.expected)).toEqual({ ok: true });
    const signature = tx.signatures[t.attestor.address];
    expect(await verifySignature(t.attestor.keyPair.publicKey, signature as never, tx.messageBytes)).toBe(
      true,
    );
    expect(tx.messageBytes.length + 1 + 2 * 64).toBeLessThanOrEqual(1_232);
  });

  it("is refused, unsigned, when the seat is taken or costs other than the principal", async () => {
    const taken = await setup({ holder: (await generateKeyPairSigner()).address });
    refusedUnsigned(await attestDraw(taken.request, taken.deps), "split-seat-taken", taken.signs());
    const dearer = await setup({ price: PRICE + 1n });
    refusedUnsigned(await attestDraw(dearer.request, dearer.deps), "split-price", dearer.signs());
  });

  it("is refused, unsigned, when the split is no longer filling, is past its deadline, or is not the program's", async () => {
    for (const [why, fields] of [
      ["full", { state: SplitState.Full }],
      ["late", { joinDeadline: NOW - 1n }],
      ["gone", null],
      ["not ours", { owner: (await generateKeyPairSigner()).address }],
    ] as const) {
      const t = await setup(fields);
      const outcome = await attestDraw(t.request, t.deps);
      expect(outcome, why).toMatchObject({ ok: false, kind: "refused", reason: "split-unavailable" });
      expect(t.signs(), why).toBe(0);
    }
  });

  it("refuses a request for a bet and a seat together", async () => {
    const t = await setup();
    const outcome = await attestDraw(
      { ...t.request, swap: { market: t.split, side: "yes", minOutput: "1" } },
      t.deps,
    );
    refusedUnsigned(outcome, "invalid-request", t.signs());
  });
});
