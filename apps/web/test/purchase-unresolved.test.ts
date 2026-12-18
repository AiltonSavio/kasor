import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { OVERDUE_MS, openPurchaseStore, type PurchaseStore } from "@/server/purchases/store";

const ANA = "AnaAnaAnaAnaAnaAnaAnaAnaAnaAnaAnaAnaAnaAna11";
const BEN = "BenBenBenBenBenBenBenBenBenBenBenBenBenBen11";
const T0 = 1_800_000_000_000;
const DAY = 86_400_000;

let dir: string;
let store: PurchaseStore;
let n = 0;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "purchases-"));
  store = openPurchaseStore({ file: join(dir, "purchases.sqlite"), network: "devnet" });
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const reserve = (at: number, packType = "onepiece_50", wallet = ANA) =>
  store.reserve({
    wallet,
    packType,
    price: 50_000_000,
    attempt: `attempt-${++n}`,
    holderHash: `tab-${n}`,
    now: at,
  });
/** A reservation with its transaction handed to the wallet. */
function handed(at: number, packType = "onepiece_50", wallet = ANA) {
  const r = reserve(at, packType, wallet);
  if (r.kind !== "created") throw new Error(`reserve gave ${r.kind}`);
  const messageHash = `hash-${n}`;
  store.issue(
    r.purchase.id,
    {
      memo: `memo-${n}`,
      signature: `sig-${n}`,
      messageHash,
      blockhash: `blockhash-${n}`,
      hintSlot: 1000,
      unsignedTx: `unsigned-${n}`,
      amount: 50_000_000,
      mint: "mint",
      destination: "treasury",
    },
    at,
  );
  return { id: r.purchase.id, messageHash };
}
/** Ana's $50 Pack, paid on chain and never opened: past the two hours and fifteen minutes, with no refund recorded. */
function paidAndOverdue() {
  const h = handed(T0);
  store.accept(h.messageHash, "signed", true, T0 + 1000);
  store.observe(h.id, { seen: "finalized", err: false, contextSlot: 2000, slot: 1990 }, T0 + 2000);
  expect(store.markOverdue(T0 + OVERDUE_MS + 1)).toBe(1);
  return h;
}

describe("a Pack Ana paid for that has not opened and has no refund recorded", () => {
  it("is not reserved for her again, however long ago she paid", () => {
    const first = paidAndOverdue();

    expect(reserve(T0 + 3 * DAY)).toMatchObject({
      kind: "refused",
      code: "PURCHASE_OPEN",
      purchase: { id: first.id },
    });
  });

  it("leaves her free to buy a different Pack, and Ben free to buy the same one", () => {
    paidAndOverdue();

    expect(reserve(T0 + 3 * DAY, "pokemon_50")).toMatchObject({ kind: "created" });
    expect(reserve(T0 + 3 * DAY, "onepiece_50", BEN)).toMatchObject({ kind: "created" });
  });

  it("is hers to buy again once its refund is recorded", () => {
    const first = paidAndOverdue();
    expect(store.resolve(first.id, { kind: "refunded", signature: "refund-1" }, T0 + 2 * DAY)).toBe(true);

    expect(reserve(T0 + 3 * DAY)).toMatchObject({ kind: "created" });
  });

  it("holds every Pack while the payment is one the operator adopted, whose Pack type is not on record", () => {
    store.adopt(
      {
        wallet: ANA,
        memo: "memo-adopted",
        signature: "sig-adopted",
        messageHash: "hash-adopted",
        blockhash: "blockhash-adopted",
        amount: 50_000_000,
        mint: "mint",
        destination: "treasury",
        slot: 1990,
        createdAt: T0,
        signedTx: "signed-adopted",
      },
      T0 + 1000,
    );

    expect(reserve(T0 + 3 * DAY)).toMatchObject({ kind: "refused", code: "PURCHASE_OPEN" });
    expect(reserve(T0 + 3 * DAY, "pokemon_50")).toMatchObject({ kind: "refused", code: "PURCHASE_OPEN" });
    expect(reserve(T0 + 3 * DAY, "onepiece_50", BEN)).toMatchObject({ kind: "created" });
  });

  it("refuses the payment she signs from a reservation still live when an earlier payment of hers is adopted", () => {
    const second = handed(T0);
    store.adopt(
      {
        wallet: ANA,
        memo: "memo-adopted",
        signature: "sig-adopted",
        messageHash: "hash-adopted",
        blockhash: "blockhash-adopted",
        amount: 50_000_000,
        mint: "mint",
        destination: "treasury",
        slot: 1990,
        createdAt: T0 - 60_000,
        signedTx: "signed-adopted",
      },
      T0 + 1000,
    );

    expect(store.acceptRefusal(second.messageHash, T0 + 2000)).toBe("PURCHASE_OPEN");
    expect(store.accept(second.messageHash, "signed", true, T0 + 2000)).toMatchObject({
      kind: "refused",
      code: "PURCHASE_OPEN",
    });
  });
});
