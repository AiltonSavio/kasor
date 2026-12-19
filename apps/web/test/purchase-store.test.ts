import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  HOLD_MS,
  type Issued,
  OVERDUE_MS,
  openPurchaseStore,
  type PurchaseStore,
} from "@/server/purchases/store";
import { beforeAlerts, openPurchaseStore as openPrevious } from "./helpers/purchaseReaderV1";

const ANA = "AnaAnaAnaAnaAnaAnaAnaAnaAnaAnaAnaAnaAnaAna11";
const BEN = "BenBenBenBenBenBenBenBenBenBenBenBenBenBen11";
const PHONE = "holder-phone";
const LAPTOP = "holder-laptop";
const T0 = 1_800_000_000_000;

let dir: string;
let file: string;
let store: PurchaseStore;
let n = 0;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "purchases-"));
  file = join(dir, "purchases.sqlite");
  store = openPurchaseStore({ file, network: "devnet" });
  n = 0;
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const issued = (): Issued => {
  n++;
  return {
    memo: `cc-memo-${n}`,
    signature: `sig-${n}`,
    messageHash: `hash-${n}`,
    blockhash: `blockhash-${n}`,
    hintSlot: 1000 + n,
    unsignedTx: `unsigned-${n}`,
    amount: 50_000_000,
    mint: "mint",
    destination: "treasury",
  };
};

function reserve(wallet = ANA, holder = PHONE, at = T0, attempt = `attempt-${Math.random()}`) {
  return store.reserve({
    wallet,
    packType: "onepiece_50",
    price: 50_000_000,
    attempt,
    holderHash: holder,
    now: at,
  });
}

function live(wallet = ANA, holder = PHONE, at = T0) {
  const r = reserve(wallet, holder, at);
  if (r.kind !== "created") throw new Error(`reserve gave ${r.kind}`);
  const i = issued();
  const p = store.issue(r.purchase.id, i, at);
  if (!p) throw new Error("issue changed nothing");
  return { ...i, id: p.id };
}

function accepted(wallet = ANA, holder = PHONE, at = T0) {
  const h = live(wallet, holder, at);
  const a = store.accept(h.messageHash, `signed-${h.signature}`, true, at + 1000);
  if (a.kind !== "accepted") throw new Error(`accept gave ${a.kind}`);
  return h;
}

const finalized = (id: string, at: number, err = false) =>
  store.observe(id, { seen: "finalized", err, contextSlot: 2000, slot: 1990 }, at);

const CARD = {
  address: "card-1",
  name: "2024 #013 Portgas D. Ace PSA 9 J",
  imageUrl: "https://img/1",
  rarity: "Common",
  insuredValue: 35,
  openSignature: "send-1",
  awardJson: "{}",
};

function raw(sql: string): string | undefined {
  try {
    store.unsafeExec(sql);
    return undefined;
  } catch (e) {
    return (e as Error).message;
  }
}

describe("Holds", () => {
  it("gives one Hold per wallet per browser, before Collector Crypt is asked", () => {
    const first = reserve(ANA, PHONE);
    expect(first.kind).toBe("created");
    const second = reserve(ANA, PHONE);
    expect(second).toMatchObject({ kind: "refused", code: "HOLD_OPEN" });
    expect(reserve(ANA, LAPTOP).kind).toBe("created");
    expect(reserve(BEN, PHONE).kind).toBe("created");
  });

  it("returns the same Purchase for a retry of the same tap", () => {
    const first = reserve(ANA, PHONE, T0, "tap-1");
    expect(reserve(ANA, PHONE, T0 + 500, "tap-1")).toMatchObject({ kind: "refused", code: "IN_PROGRESS" });
    if (first.kind !== "created") throw new Error("not created");
    const i = issued();
    store.issue(first.purchase.id, i, T0 + 1000);
    const again = reserve(ANA, PHONE, T0 + 2000, "tap-1");
    expect(again).toMatchObject({ kind: "same" });
    if (again.kind === "same") expect(again.purchase.unsignedTx).toBe(i.unsignedTx);
    store.cancel(first.purchase.id, PHONE, T0 + 3000);
    expect(reserve(ANA, PHONE, T0 + 4000, "tap-1")).toMatchObject({ kind: "refused", code: "ATTEMPT_OVER" });
  });

  it("lapses a Hold 120 s after its bytes were handed out, whoever asks next", () => {
    const h = live(ANA, PHONE, T0);
    expect(reserve(ANA, PHONE, T0 + HOLD_MS - 1).kind).toBe("refused");
    expect(reserve(BEN, LAPTOP, T0 + HOLD_MS + 1).kind).toBe("created");
    expect(store.get(h.id)?.hold).toBe("lapsed");
    expect(reserve(ANA, PHONE, T0 + HOLD_MS + 2).kind).toBe("created");
  });

  it("stops at 50 Holds in all, counting those still being built", () => {
    for (let i = 0; i < 50; i++) expect(reserve(`wallet-${i}`, `holder-${i}`).kind).toBe("created");
    expect(reserve("wallet-50", "holder-50")).toMatchObject({ kind: "refused", code: "BUSY" });
  });

  it("hands out no bytes when the Hold ended while Collector Crypt was answering", () => {
    const r = reserve();
    if (r.kind !== "created") throw new Error("not created");
    store.voidHold(r.purchase.id, "test", T0);
    expect(store.issue(r.purchase.id, issued(), T0 + 1)).toBeUndefined();
  });

  it("lets only the browser that reserved cancel", () => {
    const h = live();
    expect(store.cancel(h.id, LAPTOP, T0)).toBe(false);
    expect(store.cancel(h.id, PHONE, T0)).toBe(true);
    expect(store.get(h.id)).toMatchObject({ hold: "cancelled", payment: "unsigned", memo: h.memo });
  });

  it("voids a Hold left half-built by a crash when the store opens again", () => {
    const r = reserve();
    if (r.kind !== "created") throw new Error("not created");
    store.close();
    store = openPurchaseStore({ file, network: "devnet" });
    expect(store.get(r.purchase.id)?.hold).toBe("void");
  });
});

describe("a purchase file from before the open refusal was kept", () => {
  it("gains the column on opening and keeps its purchases; the previous build then refuses it", () => {
    const old = join(dir, "v1.sqlite");
    const previous = openPrevious({ file: old, network: "devnet" });
    const r = previous.reserve({
      wallet: "Ana",
      holderHash: "phone",
      attempt: "one",
      packType: "onepiece_50",
      price: 50_000_000,
      now: T0,
    });
    previous.close();
    if (r.kind !== "created") throw new Error(r.kind);
    const current = openPurchaseStore({ file: old, network: "devnet" });
    try {
      expect(current.get(r.purchase.id)).toMatchObject({ packType: "onepiece_50", openRefusal: null });
      current.opened(r.purchase.id, { nextAt: T0, refusal: "PACK_NOT_COVERED" }, T0);
      expect(current.get(r.purchase.id)?.openRefusal).toBe("PACK_NOT_COVERED");
    } finally {
      current.close();
    }
    expect(() => openPrevious({ file: old, network: "devnet" })).toThrow(/newer/);
  });
});

describe("acceptance and the Wallet lock", () => {
  it("accepts signed bytes once, and tells a replay the truth in every state", () => {
    const h = live();
    expect(store.accept(h.messageHash, "signed", true, T0 + 1000)).toMatchObject({
      kind: "accepted",
      purchase: { payment: "accepted", hold: "used", locksWallet: true, signedTx: "signed" },
    });
    expect(store.accept(h.messageHash, "signed", true, T0 + 2000)).toMatchObject({
      kind: "known",
      purchase: { payment: "accepted" },
    });
    finalized(h.id, T0 + 3000);
    expect(store.accept(h.messageHash, "signed", true, T0 + 4000)).toMatchObject({
      kind: "known",
      purchase: { payment: "paid" },
    });
  });

  it("refuses unknown bytes, a bad signature, an ended Hold and a late one", () => {
    expect(store.accept("no-such-hash", "signed", true, T0).kind).toBe("unknown");
    const bad = live(ANA, PHONE);
    expect(store.accept(bad.messageHash, "signed", false, T0)).toMatchObject({
      kind: "refused",
      code: "BAD_SIGNATURE",
    });
    store.cancel(bad.id, PHONE, T0);
    expect(store.accept(bad.messageHash, "signed", true, T0)).toMatchObject({
      kind: "refused",
      code: "HOLD_OVER",
    });
    const late = live(ANA, PHONE, T0);
    expect(store.accept(late.messageHash, "signed", true, T0 + HOLD_MS + 1)).toMatchObject({
      kind: "refused",
      code: "HOLD_OVER",
    });
    expect(store.get(late.id)?.payment).toBe("unsigned");
  });

  it("gives the Wallet lock to one payment and refuses a reservation while it is held", () => {
    const first = accepted(ANA, PHONE);
    expect(reserve(ANA, LAPTOP)).toMatchObject({
      kind: "refused",
      code: "PURCHASE_OPEN",
      purchase: { id: first.id },
    });
    expect(reserve(BEN, LAPTOP).kind).toBe("created");
  });

  it("ends the wallet's other Holds when a payment is accepted, so a second device cannot pay after the first Card", () => {
    const phone = live(ANA, PHONE);
    const laptop = live(ANA, LAPTOP);
    const building = reserve(ANA, "holder-tablet");
    if (building.kind !== "created") throw new Error("not created");
    expect(store.accept(phone.messageHash, "signed-phone", true, T0 + 1000).kind).toBe("accepted");
    expect(store.get(laptop.id)?.hold).toBe("superseded");
    expect(store.get(building.purchase.id)?.hold).toBe("superseded");
    expect(store.issue(building.purchase.id, issued(), T0 + 1500)).toBeUndefined();

    finalized(phone.id, T0 + 2000);
    store.candidate(phone.id, CARD, T0 + 3000);
    store.deliver(phone.id, 1995, T0 + 4000, CARD.openSignature);
    expect(store.get(phone.id)).toMatchObject({ card: "delivered", locksWallet: false });

    expect(store.accept(laptop.messageHash, "signed-laptop", true, T0 + 5000)).toMatchObject({
      kind: "refused",
      code: "HOLD_OVER",
    });
    expect(store.get(laptop.id)?.payment).toBe("unsigned");
  });

  it("finds the newest Purchase that delivered a Card, never one still holding it as a candidate", () => {
    const ana = live(ANA, PHONE);
    store.accept(ana.messageHash, "signed-ana", true, T0 + 1000);
    finalized(ana.id, T0 + 2000);
    store.candidate(ana.id, CARD, T0 + 3000);
    expect(store.latestWithCard(CARD.address)).toBeUndefined();
    store.deliver(ana.id, 1995, T0 + 4000, CARD.openSignature);
    expect(store.latestWithCard(CARD.address)).toBe(ana.id);

    // Sold back to the vault, the same Card is pulled by Ben later: his Purchase is the Card's now.
    const ben = live(BEN, LAPTOP, T0 + 10_000);
    store.accept(ben.messageHash, "signed-ben", true, T0 + 11_000);
    finalized(ben.id, T0 + 12_000);
    store.candidate(ben.id, { ...CARD, openSignature: "open-ben" }, T0 + 13_000);
    store.deliver(ben.id, 1996, T0 + 14_000, "open-ben");
    expect(store.latestWithCard(CARD.address)).toBe(ben.id);
    expect(store.latestWithCard("Other1111111111111111111111111111")).toBeUndefined();
  });

  it("does not let another wallet's acceptance end Ana's Hold", () => {
    const ana = live(ANA, PHONE);
    accepted(BEN, LAPTOP);
    expect(store.get(ana.id)?.hold).toBe("live");
  });

  it("records a payment that landed without passing through us beside another Purchase's lock", () => {
    const old = live(ANA, PHONE);
    store.cancel(old.id, PHONE, T0);
    const current = accepted(ANA, PHONE, T0 + 1000);
    finalized(old.id, T0 + 5000);
    expect(store.get(old.id)).toMatchObject({ payment: "paid", locksWallet: false, openFrom: T0 + 5000 });
    expect(store.get(current.id)).toMatchObject({ payment: "accepted", locksWallet: true });
  });
});

describe("review round 1", () => {
  it("S1: a payment that lands without passing through us also ends the wallet's other Holds", () => {
    const phone = live(ANA, PHONE);
    const laptop = live(ANA, LAPTOP);
    const ben = live(BEN, "holder-ben");
    finalized(phone.id, T0 + 2000);
    expect(store.get(phone.id)).toMatchObject({ payment: "paid", hold: "used", locksWallet: false });
    expect(store.get(laptop.id)?.hold).toBe("superseded");
    expect(store.get(ben.id)?.hold).toBe("live");
    expect(store.accept(laptop.messageHash, "signed-laptop", true, T0 + 3000)).toMatchObject({
      kind: "refused",
      code: "HOLD_OVER",
    });
  });

  it("S3: a finalized payment is recorded even when its slot is behind a later provisional view", () => {
    const h = accepted();
    store.observe(h.id, { seen: "confirmed", err: false, contextSlot: 130 }, T0 + 2000);
    store.observe(h.id, { seen: "finalized", err: false, contextSlot: 105, slot: 105 }, T0 + 3000);
    expect(store.get(h.id)).toMatchObject({ payment: "paid", paidSlot: 105 });
  });

  it("S7: finality is written only for the delivery that was checked, never for a newer or disputed candidate", () => {
    const h = accepted();
    finalized(h.id, T0 + 1500);
    store.candidate(h.id, CARD, T0 + 2000);
    store.candidate(h.id, { ...CARD, openSignature: "send-1b" }, T0 + 2500);
    expect(store.deliver(h.id, 1995, T0 + 3000, "send-1")).toBe(false);
    expect(store.get(h.id)?.card).toBe("candidate");
    store.candidate(h.id, { ...CARD, address: "card-2", openSignature: "send-2" }, T0 + 3500);
    expect(store.deliver(h.id, 1995, T0 + 4000, "send-1b")).toBe(false);
    expect(store.get(h.id)).toMatchObject({ card: "candidate", openHold: "different-card" });
  });

  it("S8: an openPack call that was in flight when the server died is not repeated for 30 s after the restart", () => {
    const h = accepted();
    finalized(h.id, T0 + 1500);
    store.openStarted(h.id, T0 + 2000);
    store.close();
    store = openPurchaseStore({ file, network: "devnet", now: () => T0 + 5000 });
    expect(store.dueOpen(T0 + 5001).map((p) => p.id)).toEqual([]);
    expect(store.dueOpen(T0 + 35_001).map((p) => p.id)).toEqual([h.id]);
  });

  it("S14: no row can be inserted already accepted, and signed bytes cannot be cleared", () => {
    expect(
      raw(
        `INSERT INTO purchases (id, network, wallet, created_at, hold, payment, updated_at, cause) VALUES ('x', 'devnet', 'w', 1, 'used', 'accepted', 1, 'bad')`,
      ),
    ).toMatch(/insert/);
    const h = accepted();
    expect(raw(`UPDATE purchases SET signed_tx=NULL, version=version+1 WHERE id='${h.id}'`)).toMatch(
      /signed/,
    );
  });

  it("S14: the Wallet lock cannot be dropped while the payment is still in flight or the paid pack unopened", () => {
    const h = accepted();
    expect(raw(`UPDATE purchases SET holds_lock=0, version=version+1 WHERE id='${h.id}'`)).toMatch(/lock/);
    finalized(h.id, T0 + 2000);
    expect(raw(`UPDATE purchases SET holds_lock=0, version=version+1 WHERE id='${h.id}'`)).toMatch(/lock/);
  });

  it("S17: stops opening a paid pack seven days after its payment", () => {
    const h = accepted();
    finalized(h.id, T0 + 1500);
    expect(store.dueOpen(T0 + 6 * 86_400_000).length).toBe(1);
    expect(store.dueOpen(T0 + 8 * 86_400_000).length).toBe(0);
  });
});

describe("review round 2", () => {
  it("N3: a payment that finalized with an error ends none of the wallet's other Holds", () => {
    const phone = live(ANA, PHONE);
    const laptop = live(ANA, LAPTOP);
    finalized(phone.id, T0 + 2000, true);
    expect(store.get(phone.id)?.payment).toBe("failed");
    expect(store.get(laptop.id)?.hold).toBe("live");
    expect(store.accept(laptop.messageHash, "signed-laptop", true, T0 + 3000).kind).toBe("accepted");
  });

  it("N4: a file made by older code gets today's rules when it is opened", () => {
    store.close();
    file = join(dir, "before-alerts.sqlite");
    const db = new DatabaseSync(file);
    try {
      db.exec(beforeAlerts);
    } finally {
      db.close();
    }
    store = openPurchaseStore({ file, network: "devnet" });
    const h = accepted();
    expect(
      raw(`UPDATE purchases SET payment='unsigned', holds_lock=0, version=version+1 WHERE id='${h.id}'`),
    ).toMatch(/payment|lock/);
    expect(raw(`DELETE FROM purchases WHERE id='${h.id}'`)).toMatch(/deleted/);
  });

  it("14: expired cannot be written without the origin block's slot", () => {
    const h = accepted();
    expect(
      raw(
        `UPDATE purchases SET payment='expired', holds_lock=0, proof_kind='run', proof_last_slot=1, proof_last_hash='h', proof_rpc='r', version=version+1 WHERE id='${h.id}'`,
      ),
    ).toMatch(/proof/);
  });

  it("N7: says before the journal is written why bytes would be refused, and nothing when they would be taken", () => {
    const phone = live(ANA, PHONE);
    const laptop = live(ANA, LAPTOP);
    expect(store.acceptRefusal(phone.messageHash, T0 + 1000)).toBeUndefined();
    expect(store.acceptRefusal(phone.messageHash, T0 + HOLD_MS + 1)).toBe("HOLD_OVER");
    store.accept(phone.messageHash, "signed", true, T0 + 1000);
    expect(store.acceptRefusal(laptop.messageHash, T0 + 2000)).toBe("HOLD_OVER");
    expect(store.acceptRefusal(phone.messageHash, T0 + 2000)).toBeUndefined();
  });
});

describe("alerts that must not be lost", () => {
  it("stores the overdue alert with the overdue flag, and keeps it until it is marked sent", () => {
    const h = accepted();
    finalized(h.id, T0 + 2000);
    expect(store.pendingAlerts()).toEqual([]);
    store.markOverdue(T0 + OVERDUE_MS + 1);
    const [alert] = store.pendingAlerts();
    expect(alert).toMatchObject({ event: "paid-overdue", purchaseId: h.id });
    store.close();
    store = openPurchaseStore({ file, network: "devnet" });
    expect(store.pendingAlerts().map((a) => a.id)).toEqual([alert?.id]);
    store.alertSent(alert?.id as number, T0 + OVERDUE_MS + 5000);
    expect(store.pendingAlerts()).toEqual([]);
    store.markOverdue(T0 + OVERDUE_MS + 10_000);
    expect(store.pendingAlerts()).toEqual([]);
  });
});

describe("what the chain says", () => {
  it("makes only a finalized read final, and keeps a provisional one provisional", () => {
    const h = accepted();
    store.observe(h.id, { seen: "confirmed", err: false, contextSlot: 100 }, T0 + 2000);
    expect(store.get(h.id)).toMatchObject({ payment: "accepted", seen: "confirmed", seenErr: false });
    store.observe(h.id, { seen: "none", err: false, contextSlot: 110 }, T0 + 3000);
    expect(store.get(h.id)).toMatchObject({ payment: "accepted", seen: "none" });
    store.observe(h.id, { seen: "confirmed", err: true, contextSlot: 120 }, T0 + 4000);
    expect(store.get(h.id)).toMatchObject({ payment: "accepted", seen: "confirmed", seenErr: true });
    store.observe(h.id, { seen: "finalized", err: false, contextSlot: 130, slot: 125 }, T0 + 5000);
    expect(store.get(h.id)).toMatchObject({ payment: "paid", paidSlot: 125, locksWallet: true });
  });

  it("ignores an older view of the chain", () => {
    const h = accepted();
    store.observe(h.id, { seen: "confirmed", err: false, contextSlot: 200 }, T0 + 2000);
    store.observe(h.id, { seen: "none", err: false, contextSlot: 150 }, T0 + 3000);
    expect(store.get(h.id)?.seen).toBe("confirmed");
  });

  it("releases the lock on a finalized error, and never changes a final Payment", () => {
    const h = accepted();
    finalized(h.id, T0 + 2000, true);
    expect(store.get(h.id)).toMatchObject({ payment: "failed", locksWallet: false });
    finalized(h.id, T0 + 3000, false);
    expect(store.get(h.id)?.payment).toBe("failed");
    expect(raw(`UPDATE purchases SET payment='paid', version=version+1 WHERE id='${h.id}'`)).toMatch(
      /payment/,
    );
  });

  it("writes expired only with a proof, and lets the chain overrule it", () => {
    const h = accepted();
    expect(
      raw(`UPDATE purchases SET payment='expired', holds_lock=0, version=version+1 WHERE id='${h.id}'`),
    ).toMatch(/proof/);
    store.expire(
      h.id,
      { kind: "run", originSlot: 10, lastSlot: 180, lastHash: "hash", rpc: "rpc" },
      T0 + 200_000,
    );
    expect(store.get(h.id)).toMatchObject({ payment: "expired", locksWallet: false });
    finalized(h.id, T0 + 300_000);
    expect(store.get(h.id)?.payment).toBe("paid");
  });

  it("does not write an event for a read that changed nothing", () => {
    const h = accepted();
    store.observe(h.id, { seen: "confirmed", err: false, contextSlot: 100 }, T0 + 2000);
    const before = store.events(h.id).length;
    const seq = store.seq();
    store.observe(h.id, { seen: "confirmed", err: false, contextSlot: 101 }, T0 + 3000);
    expect(store.events(h.id).length).toBe(before);
    expect(store.seq()).toBe(seq);
  });
});

describe("Cards", () => {
  it("delivers only a candidate of a paid Purchase, and then never changes it", () => {
    const h = accepted();
    store.candidate(h.id, CARD, T0 + 2000);
    expect(store.get(h.id)).toMatchObject({ card: "candidate", cardAddress: "card-1", locksWallet: true });
    expect(store.deliver(h.id, 1995, T0 + 3000, CARD.openSignature)).toBe(false);
    finalized(h.id, T0 + 4000);
    expect(store.deliver(h.id, 1995, T0 + 5000, CARD.openSignature)).toBe(true);
    expect(store.get(h.id)).toMatchObject({ card: "delivered", deliveredSlot: 1995, locksWallet: false });
    expect(store.candidate(h.id, { ...CARD, address: "card-2", openSignature: "send-2" }, T0 + 6000)).toBe(
      "delivered",
    );
    expect(store.get(h.id)?.cardAddress).toBe("card-1");
    expect(raw(`UPDATE purchases SET card_address='x', version=version+1 WHERE id='${h.id}'`)).toMatch(
      /delivered/,
    );
  });

  it("rewrites a candidate when the same Card is sent again, and stops on a different Card", () => {
    const h = accepted();
    store.candidate(h.id, CARD, T0 + 2000);
    expect(store.candidate(h.id, { ...CARD, openSignature: "send-1b" }, T0 + 3000)).toBe("candidate");
    expect(store.get(h.id)?.openSignature).toBe("send-1b");
    expect(store.candidate(h.id, { ...CARD, address: "card-2", openSignature: "send-2" }, T0 + 4000)).toBe(
      "conflict",
    );
    expect(store.get(h.id)).toMatchObject({ cardAddress: "card-1", openHold: "different-card" });
  });

  it("lets the Payment fail after a candidate was seen: the failure is recorded and nothing is delivered", () => {
    const h = accepted();
    store.candidate(h.id, CARD, T0 + 2000);
    finalized(h.id, T0 + 3000, true);
    expect(store.get(h.id)).toMatchObject({ payment: "failed", card: "candidate", locksWallet: false });
    expect(store.deliver(h.id, 1995, T0 + 4000, CARD.openSignature)).toBe(false);
  });

  it("withdraws a candidate whose delivery left the chain, and can take a new one", () => {
    const h = accepted();
    store.candidate(h.id, CARD, T0 + 2000);
    expect(store.withdrawCandidate(h.id, T0 + 3000)).toBe(true);
    expect(store.get(h.id)).toMatchObject({ card: "none", cardAddress: null, openSignature: null });
    expect(store.candidate(h.id, { ...CARD, address: "card-2", openSignature: "send-2" }, T0 + 4000)).toBe(
      "candidate",
    );
    finalized(h.id, T0 + 5000);
    store.deliver(h.id, 1995, T0 + 6000, "send-2");
    expect(store.withdrawCandidate(h.id, T0 + 7000)).toBe(false);
    expect(raw(`UPDATE purchases SET card='none', version=version+1 WHERE id='${h.id}'`)).toMatch(/card/);
  });

  it("marks an openPack call before it is made and clears the mark when its answer is stored", () => {
    const h = accepted();
    store.openStarted(h.id, T0 + 2000);
    expect(store.get(h.id)?.openInflightAt).toBe(T0 + 2000);
    store.opened(h.id, { nextAt: T0 + 3500, unheard: true }, T0 + 2500);
    expect(store.get(h.id)?.openInflightAt).toBe(T0 + 2000);
    store.opened(h.id, { nextAt: T0 + 5000 }, T0 + 4000);
    expect(store.get(h.id)?.openInflightAt).toBeNull();
  });

  it("never counts one delivery for two Purchases", () => {
    const a = accepted(ANA, PHONE);
    const b = accepted(BEN, LAPTOP);
    store.candidate(a.id, CARD, T0 + 2000);
    expect(() => store.candidate(b.id, CARD, T0 + 3000)).toThrow();
  });
});

describe("overdue and resolutions", () => {
  it("marks a paid, unopened Purchase overdue after 2 h 15 min: the lock goes for other Packs, the payment stays", () => {
    const h = accepted();
    finalized(h.id, T0 + 2000);
    expect(store.markOverdue(T0 + OVERDUE_MS - 1)).toBe(0);
    expect(store.markOverdue(T0 + OVERDUE_MS + 1)).toBe(1);
    expect(store.get(h.id)).toMatchObject({
      payment: "paid",
      locksWallet: false,
      overdueAt: T0 + OVERDUE_MS + 1,
    });
    expect(reserve(ANA, LAPTOP, T0 + OVERDUE_MS + 2)).toMatchObject({
      kind: "refused",
      code: "PURCHASE_OPEN",
    });
    expect(
      store.reserve({
        wallet: ANA,
        packType: "pokemon_50",
        price: 50_000_000,
        attempt: "another-pack",
        holderHash: LAPTOP,
        now: T0 + OVERDUE_MS + 2,
      }).kind,
    ).toBe("created");
  });

  it("never resolves a payment whose bytes can still land", () => {
    const h = accepted();
    expect(store.resolve(h.id, { kind: "written-off", note: "test" }, T0)).toBe(false);
    expect(
      raw(
        `UPDATE purchases SET resolution='written-off', resolution_note='x', holds_lock=0, version=version+1 WHERE id='${h.id}'`,
      ),
    ).toMatch(/resolution/);
  });

  it("writes off only an overdue Purchase with a note, and delivers nothing afterwards", () => {
    const h = accepted();
    finalized(h.id, T0 + 2000);
    expect(store.resolve(h.id, { kind: "written-off", note: "why" }, T0 + 3000)).toBe(false);
    store.markOverdue(T0 + OVERDUE_MS + 1);
    expect(store.resolve(h.id, { kind: "written-off", note: "" }, T0 + OVERDUE_MS + 2)).toBe(false);
    expect(store.resolve(h.id, { kind: "written-off", note: "why" }, T0 + OVERDUE_MS + 2)).toBe(true);
    expect(store.candidate(h.id, CARD, T0 + OVERDUE_MS + 3)).toBe("resolved");
    expect(store.get(h.id)?.card).toBe("none");
  });

  it("records a refund with its signature, once, for one Purchase", () => {
    const a = accepted(ANA, PHONE);
    const b = accepted(BEN, LAPTOP);
    finalized(a.id, T0 + 2000);
    finalized(b.id, T0 + 2000);
    expect(store.resolve(a.id, { kind: "refunded", signature: "refund-1" }, T0 + 3000)).toBe(true);
    expect(store.get(a.id)).toMatchObject({ resolution: "refunded", locksWallet: false });
    expect(() => store.resolve(b.id, { kind: "refunded", signature: "refund-1" }, T0 + 3000)).toThrow();
  });
});

describe("the database refuses what no method would write", () => {
  it("refuses a move backwards, a changed memo and a skipped version", () => {
    const h = accepted();
    expect(raw(`UPDATE purchases SET hold='live', version=version+1 WHERE id='${h.id}'`)).toMatch(/hold/);
    expect(
      raw(`UPDATE purchases SET payment='unsigned', holds_lock=0, version=version+1 WHERE id='${h.id}'`),
    ).toMatch(/payment|lock/);
    expect(raw(`UPDATE purchases SET memo='other', version=version+1 WHERE id='${h.id}'`)).toMatch(/issued/);
    expect(raw(`UPDATE purchases SET last_error='x' WHERE id='${h.id}'`)).toMatch(/version/);
    expect(raw(`DELETE FROM purchases WHERE id='${h.id}'`)).toMatch(/deleted/);
  });

  it("refuses a lock nobody signed for, and a lock on a finished Payment", () => {
    const h = accepted();
    const other = live(BEN, LAPTOP);
    expect(raw(`UPDATE purchases SET holds_lock=1, version=version+1 WHERE id='${other.id}'`)).toMatch(
      /lock/,
    );
    finalized(h.id, T0 + 2000, true);
    expect(raw(`UPDATE purchases SET holds_lock=1, version=version+1 WHERE id='${h.id}'`)).toMatch(/lock/);
  });

  it("writes one event for each real change and none for a refused one", () => {
    const h = accepted();
    const events = store.events(h.id);
    expect(events.map((e) => `${e.hold}/${e.payment}`)).toEqual([
      "reserving/unsigned",
      "live/unsigned",
      "used/accepted",
    ]);
    raw(`UPDATE purchases SET payment='unsigned', version=version+1 WHERE id='${h.id}'`);
    expect(store.events(h.id).length).toBe(events.length);
  });
});

describe("reads", () => {
  it("lists only what the wallet signed for, the lock holder first", () => {
    const delivered = accepted(ANA, PHONE, T0);
    finalized(delivered.id, T0 + 2000);
    store.candidate(delivered.id, CARD, T0 + 3000);
    store.deliver(delivered.id, 1995, T0 + 4000, CARD.openSignature);
    const cancelled = live(ANA, PHONE, T0 + 5000);
    store.cancel(cancelled.id, PHONE, T0 + 5000);
    const failed = accepted(ANA, PHONE, T0 + 6000);
    finalized(failed.id, T0 + 7000, true);
    const elsewhere = live(ANA, LAPTOP, T0 + 7500);
    const open = accepted(ANA, PHONE, T0 + 8000);
    expect(store.get(elsewhere.id)?.hold).toBe("superseded");
    const list = store.listForWallet(ANA, { now: T0 + 11_000, windowMs: 86_400_000, limit: 50 });
    expect(list.purchases.map((p) => p.id)).toEqual([open.id, delivered.id]);
    expect(list.seq).toBe(store.seq());
  });

  it("drops a delivered Card from the list once the Buyback Window has passed, never an unopened one", () => {
    const delivered = accepted(ANA, PHONE, T0);
    finalized(delivered.id, T0 + 2000);
    store.candidate(delivered.id, CARD, T0 + 3000);
    store.deliver(delivered.id, 1995, T0 + 4000, CARD.openSignature);
    const unopened = accepted(ANA, PHONE, T0 + 5000);
    finalized(unopened.id, T0 + 6000);
    store.markOverdue(T0 + 10 * 86_400_000);
    const list = store.listForWallet(ANA, { now: T0 + 10 * 86_400_000, windowMs: 86_400_000, limit: 50 });
    expect(list.purchases.map((p) => p.id)).toEqual([unopened.id]);
  });
});

describe("the file", () => {
  it("is owned by one process: a second one cannot write it", () => {
    const script = `const {DatabaseSync}=require("node:sqlite");const d=new DatabaseSync(process.argv[1]);try{d.exec("BEGIN IMMEDIATE");console.log("opened")}catch(e){console.log("refused:"+e.message)}`;
    const out = spawnSync(process.execPath, ["-e", script, file], { encoding: "utf8" }).stdout;
    expect(out).toMatch(/refused:.*locked/);
  });

  it("backs up a payment that was accepted a moment ago, and the backup opens", () => {
    const h = accepted();
    const dest = join(dir, "backup.sqlite");
    store.backup(dest);
    const copy = new DatabaseSync(dest);
    const row = copy.prepare("SELECT payment, signed_tx FROM purchases WHERE id = ?").get(h.id);
    copy.close();
    expect(row).toMatchObject({ payment: "accepted", signed_tx: `signed-${h.signature}` });
  });

  it("keeps every Purchase across a close and reopen, and refuses a file from newer code", () => {
    const h = accepted();
    store.close();
    store = openPurchaseStore({ file, network: "devnet" });
    expect(store.get(h.id)).toMatchObject({ payment: "accepted", locksWallet: true });
    store.close();
    const db = new DatabaseSync(file);
    db.exec("PRAGMA user_version = 999");
    db.close();
    expect(() => openPurchaseStore({ file, network: "devnet" })).toThrow(/newer/);
    const fix = new DatabaseSync(file);
    fix.exec("PRAGMA user_version = 2");
    fix.close();
    store = openPurchaseStore({ file, network: "devnet" });
  });

  it("refuses a file that holds another network's Purchases", () => {
    accepted();
    store.close();
    expect(() => openPurchaseStore({ file, network: "mainnet" })).toThrow(/devnet/);
    store = openPurchaseStore({ file, network: "devnet" });
  });
});

describe("operator commands", () => {
  it("applies a command once: a replay returns the first result and changes nothing", () => {
    const h = accepted();
    finalized(h.id, T0 + 2000);
    const first = store.command("cmd-1", T0 + 3000, () =>
      String(store.resolve(h.id, { kind: "refunded", signature: "refund-9" }, T0 + 3000)),
    );
    expect(first).toEqual({ result: "true", replay: false });
    const version = store.get(h.id)?.version;
    const again = store.command("cmd-1", T0 + 4000, () => "should not run");
    expect(again).toEqual({ result: "true", replay: true });
    expect(store.get(h.id)?.version).toBe(version);
  });

  it("writes neither the change nor the command when the change throws", () => {
    const h = accepted();
    expect(() =>
      store.command("cmd-2", T0, () => {
        store.observe(h.id, { seen: "confirmed", err: false, contextSlot: 5 }, T0);
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(store.get(h.id)?.seen).toBe("none");
    expect(store.command("cmd-2", T0, () => "ok")).toEqual({ result: "ok", replay: false });
  });
});

it("reports a live hold as lapsed at the same instant acceptance closes, even before cleanup", async () => {
  const { effectiveHold } = await import("@/server/purchases/store");
  const held = { hold: "live", handedAt: T0 } as const;
  expect(effectiveHold(held, T0 + HOLD_MS - 1)).toBe("live");
  expect(effectiveHold(held, T0 + HOLD_MS)).toBe("lapsed");
  expect(effectiveHold({ ...held, hold: "used" }, T0 + HOLD_MS)).toBe("used");
});
