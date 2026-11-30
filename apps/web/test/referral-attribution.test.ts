// Ticket 43: a referral code is bound on the server when the activity starts (the pack's reservation, the Draw's attestation),
// to that exact Purchase or attested Draw, and credited only when our own record or the chain shows it completed. A stranger
// who knows a wallet and a signature cannot claim it: only the message the Player signed carries the binding.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  address,
  appendTransactionMessageInstruction,
  blockhash,
  compileTransaction,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bindDraw, bindRip, drawMessageHash } from "@/server/referrals/bind";
import { type LandedTx, type PurchaseFacts, reconcileReferrals } from "@/server/referrals/reconcile";
import { openReferralStore, type ReferralStore } from "@/server/referrals/store";
import { referralTotals } from "@/server/referrals/totals";

const ANA = "A4ahkivAG4NoZAE8Sy4qv8nn2DU9yoXRQcttuCeGtTJv";
const BEN = "9ZSgA3PMjeAU8K6CWzgJ8oDnhZwwSgHZu6KP3X95t7Jq";
const CARD = "BYbbpywfd3AuB98Djq1zqz2rbCHYiLKM6hG84pNoCe1z";
const LOAN = "Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs";
const PROGRAM = "DApmD54mytd2rJ8G3Yj9bBj8fw14Acqp1NMq11BwjfTh";
const HOUR = 3_600_000;

/** An attested Draw as the Attestor hands it out: a v0 transaction, base64, its signatures empty or filled. */
function drawWire(seed: number, signature?: number) {
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(address(ANA), m),
    (m) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: blockhash("EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG"), lastValidBlockHeight: 1n },
        m,
      ),
    (m) =>
      appendTransactionMessageInstruction(
        { programAddress: address(PROGRAM), data: new Uint8Array([seed]) },
        m,
      ),
  );
  const tx = compileTransaction(message);
  if (signature !== undefined) {
    const filled = { ...tx, signatures: { ...tx.signatures, [ANA]: new Uint8Array(64).fill(signature) } };
    return getBase64EncodedWireTransaction(filled as typeof tx);
  }
  return getBase64EncodedWireTransaction(tx);
}

const attested = (transaction: string, player = ANA) => ({
  ok: true as const,
  transaction,
  blockhash: "x",
  lastValidBlockHeight: "1",
  draw: {
    card: CARD,
    custody: "c",
    loan: LOAN,
    player,
    attestor: "a",
    principal: "20000000",
    fee: "200000",
    floor: "0",
    windowEnd: "0",
    deadline: "0",
  },
});

let dir: string;
let store: ReferralStore;
let now: number;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "referrals-"));
  store = openReferralStore({ file: join(dir, "referrals.sqlite"), network: "devnet" });
  now = 1_000_000;
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const paid = (over: Partial<PurchaseFacts> = {}): PurchaseFacts => ({
  wallet: ANA,
  payment: "paid",
  card: "delivered",
  resolved: false,
  amount: 25_000_000n,
  cardAddress: CARD,
  deliveredAt: 2_000_000,
  ...over,
});

function reconcile(input: {
  purchases?: Record<string, PurchaseFacts>;
  landed?: (LandedTx & { signature: string })[];
}) {
  return reconcileReferrals({
    store,
    now: () => now,
    readPurchases: async (ids) =>
      new Map(ids.flatMap((id) => (input.purchases?.[id] ? [[id, input.purchases[id]]] : []))),
    loanSignatures: async () =>
      (input.landed ?? []).map((t) => ({ signature: t.signature, blockTime: t.blockTime })),
    readLanded: async (sig) => input.landed?.find((t) => t.signature === sig),
  });
}

describe("binding a code when the activity starts", () => {
  it("binds a reservation's code to its Purchase, and keeps the first code for it", () => {
    expect(bindRip(store, { ref: "CardsIO", wallet: ANA, purchaseId: "p1" }, now)).toBe(true);
    expect(bindRip(store, { ref: "other", wallet: ANA, purchaseId: "p1" }, now)).toBe(false);
    expect(bindRip(store, { ref: undefined, wallet: ANA, purchaseId: "p2" }, now)).toBe(false);
    expect(bindRip(store, { ref: "<b>", wallet: ANA, purchaseId: "p3" }, now)).toBe(false);
    expect(store.list().map((r) => [r.key, r.code, r.status])).toEqual([["p1", "cardsio", "pending"]]);
  });

  it("binds an attested Draw by its message, which the Player's signature does not change", () => {
    const unsigned = drawWire(1);
    expect(bindDraw(store, { ref: "ana", outcome: attested(unsigned) }, now)).toBe(true);
    const [bound] = store.list();
    expect(bound).toMatchObject({
      kind: "borrow",
      code: "ana",
      wallet: ANA,
      card: CARD,
      loan: LOAN,
      principal: 20_000_000n,
      fee: 200_000n,
      boundAt: now,
    });
    expect(bound?.key).toBe(drawMessageHash(drawWire(1, 7)));
    expect(drawMessageHash(drawWire(2))).not.toBe(bound?.key);
  });
});

describe("crediting a rip", () => {
  it("credits the paid amount once the Card is delivered to the wallet that reserved it", async () => {
    bindRip(store, { ref: "cardsio", wallet: ANA, purchaseId: "p1" }, now);
    await reconcile({ purchases: { p1: paid() } });
    expect(store.list()[0]).toMatchObject({
      status: "credited",
      amount: 25_000_000n,
      convertedAt: 2_000_000,
    });
  });

  it("waits while the pack opens, and drops a rip that failed, was refunded or is another wallet's", async () => {
    for (const id of ["opening", "failed", "refunded", "bens"])
      bindRip(store, { ref: "cardsio", wallet: ANA, purchaseId: id }, now);
    await reconcile({
      purchases: {
        opening: paid({ card: "candidate", deliveredAt: null }),
        failed: paid({ payment: "failed", card: "none" }),
        refunded: paid({ resolved: true }),
        bens: paid({ wallet: BEN }),
      },
    });
    expect(Object.fromEntries(store.list().map((r) => [r.key, r.status]))).toEqual({
      opening: "pending",
      failed: "void",
      refunded: "void",
      bens: "void",
    });
  });
});

describe("a rip whose Purchase is not in the record", () => {
  it("waits a day, then is dropped", async () => {
    bindRip(store, { ref: "cardsio", wallet: ANA, purchaseId: "gone" }, now);
    await reconcile({});
    expect(store.list()[0]?.status).toBe("pending");
    now += 24 * HOUR;
    await reconcile({});
    expect(store.list()[0]).toMatchObject({ status: "void", voidReason: "no such Purchase" });
  });
});

describe("crediting a borrow", () => {
  it("credits the principal and the fee when the attested Draw is finalized", async () => {
    bindDraw(store, { ref: "ana", outcome: attested(drawWire(1)) }, now);
    const key = drawMessageHash(drawWire(1));
    await reconcile({ landed: [{ signature: "sig1", messageHash: key, failed: false, blockTime: 1_500 }] });
    expect(store.list()[0]).toMatchObject({
      status: "credited",
      amount: 20_000_000n,
      fee: 200_000n,
      signature: "sig1",
      convertedAt: 1_500_000,
    });
  });

  it("credits nothing for another transaction on the same Loan, and drops a Draw that never landed after an hour", async () => {
    bindDraw(store, { ref: "ana", outcome: attested(drawWire(1)) }, now);
    const other = {
      signature: "sig2",
      messageHash: drawMessageHash(drawWire(9)),
      failed: false,
      blockTime: 1_500,
    };
    await reconcile({ landed: [other] });
    expect(store.list()[0]?.status).toBe("pending");
    now += HOUR;
    await reconcile({ landed: [other] });
    expect(store.list()[0]?.status).toBe("void");
  });

  it("reads in full only the Loan's transactions from after the attestation", async () => {
    bindDraw(store, { ref: "ana", outcome: attested(drawWire(1)) }, now);
    const read: string[] = [];
    await reconcileReferrals({
      store,
      now: () => now,
      readPurchases: async () => new Map(),
      loanSignatures: async () => [
        { signature: "new", blockTime: now / 1000 + 30 },
        { signature: "old", blockTime: now / 1000 - 3600 },
      ],
      readLanded: async (sig) => {
        read.push(sig);
        return undefined;
      },
    });
    expect(read).toEqual(["new"]);
  });

  it("drops a Draw whose transaction failed", async () => {
    bindDraw(store, { ref: "ana", outcome: attested(drawWire(1)) }, now);
    const key = drawMessageHash(drawWire(1));
    await reconcile({ landed: [{ signature: "sig1", messageHash: key, failed: true, blockTime: 1_500 }] });
    expect(store.list()[0]?.status).toBe("void");
  });
});

describe("the totals a payout is worked out from", () => {
  it("adds each code's credited rips and borrows that converted inside the period", async () => {
    bindRip(store, { ref: "cardsio", wallet: ANA, purchaseId: "p1" }, now);
    bindRip(store, { ref: "cardsio", wallet: BEN, purchaseId: "p2" }, now);
    bindRip(store, { ref: "ana", wallet: ANA, purchaseId: "late" }, now);
    bindDraw(store, { ref: "cardsio", outcome: attested(drawWire(1)) }, now);
    const key = drawMessageHash(drawWire(1));
    await reconcile({
      purchases: {
        p1: paid(),
        p2: paid({ wallet: BEN, amount: 50_000_000n }),
        late: paid({ deliveredAt: 9_000_000 }),
      },
      landed: [{ signature: "sig1", messageHash: key, failed: false, blockTime: 1_500 }],
    });
    expect(referralTotals(store.list(), { from: 0, to: 5_000_000 })).toEqual([
      { code: "cardsio", rips: 2, ripVolume: 75_000_000n, borrows: 1, borrowed: 20_000_000n, fees: 200_000n },
    ]);
  });
});
