import { randomBytes } from "node:crypto";
import type { SQLInputValue } from "node:sqlite";
import type { Network } from "@/lib/config";
import { OPEN_WINDOW_MS, REFUND_BY_MS, REFUND_FROM_MS } from "@/lib/packWait";
import { num, openRecordFile, type Row, str } from "../recordFile";
import { purchaseFile } from "./file";

export const HOLD_MS = 120_000;
export const OVERDUE_MS = OPEN_WINDOW_MS + 15 * 60_000;
/** How long after its refund was due a stuck Pack is still asked about. */
export const REFUND_ASKED_FOR_MS = 24 * 60 * 60_000;
export const MAX_HOLDS = 50;
export const OPEN_FOR_MS = 7 * 86_400_000;
export const UNHEARD_WAIT_MS = 30_000;
export const PROOF_AFTER_MS = 150_000;

export type Hold = "reserving" | "live" | "used" | "cancelled" | "lapsed" | "superseded" | "void";
/** The payment window closes even if no later reservation has swept lapsed holds yet. */
export function effectiveHold(p: Pick<Purchase, "hold" | "handedAt">, now: number): Hold {
  return p.hold === "live" && (p.handedAt ?? 0) <= now - HOLD_MS ? "lapsed" : p.hold;
}

export type Payment = "unsigned" | "accepted" | "paid" | "failed" | "expired";
export type CardState = "none" | "candidate" | "delivered";
export type Seen = "none" | "processed" | "confirmed" | "finalized";
export type Resolution = "refunded" | "written-off";

export type Purchase = {
  id: string;
  network: Network;
  wallet: string;
  packType: string | null;
  price: number | null;
  createdAt: number;
  updatedAt: number;
  version: number;
  hold: Hold;
  payment: Payment;
  card: CardState;
  memo: string | null;
  signature: string | null;
  messageHash: string | null;
  blockhash: string | null;
  hintSlot: number | null;
  unsignedTx: string | null;
  amount: number | null;
  mint: string | null;
  destination: string | null;
  handedAt: number | null;
  originSlot: number | null;
  signedTx: string | null;
  acceptedAt: number | null;
  locksWallet: boolean;
  openFrom: number | null;
  forwardAttempts: number;
  forwardNextAt: number | null;
  forwardDone: boolean;
  seen: Seen;
  seenErr: boolean;
  seenContextSlot: number | null;
  paidSlot: number | null;
  proofNextAt: number | null;
  cardAddress: string | null;
  cardName: string | null;
  cardImage: string | null;
  cardRarity: string | null;
  cardInsured: number | null;
  openSignature: string | null;
  candidateAt: number | null;
  deliveredAt: number | null;
  deliveredSlot: number | null;
  openAttempts: number;
  openNextAt: number | null;
  openInflightAt: number | null;
  openHold: string | null;
  overdueAt: number | null;
  resolution: Resolution | null;
  resolutionSignature: string | null;
  lastError: string | null;
  /** Collector Crypt's last answer refused to open the Pack for a reason the buyer is told (`PACK_NOT_COVERED`). */
  openRefusal: string | null;
};

export type Issued = {
  memo: string;
  signature: string;
  messageHash: string;
  blockhash: string;
  hintSlot: number;
  unsignedTx: string;
  amount: number;
  mint: string;
  destination: string;
};

export type CardInput = {
  address: string;
  name: string;
  imageUrl: string | undefined;
  rarity: string | undefined;
  insuredValue: number | undefined;
  openSignature: string;
  awardJson: string;
};

export type Observation = { seen: Seen; err: boolean; contextSlot: number; slot?: number };
export type Proof = {
  kind: "run" | "orphan";
  originSlot: number;
  lastSlot: number;
  lastHash: string;
  rpc: string;
};

export type ReserveResult =
  | { kind: "created" | "same"; purchase: Purchase }
  | {
      kind: "refused";
      code: "IN_PROGRESS" | "ATTEMPT_OVER" | "PURCHASE_OPEN" | "HOLD_OPEN" | "BUSY";
      purchase?: Purchase;
    };

export type AcceptResult =
  | { kind: "accepted" | "known"; purchase: Purchase }
  | { kind: "refused"; code: "HOLD_OVER" | "BAD_SIGNATURE" | "PURCHASE_OPEN"; purchase: Purchase }
  | { kind: "unknown" };

export type PurchaseEvent = {
  at: number;
  version: number;
  hold: Hold;
  payment: Payment;
  card: CardState;
  seen: Seen;
  cause: string;
};

function toPurchase(r: Row): Purchase {
  return {
    id: String(r.id),
    network: r.network as Network,
    wallet: String(r.wallet),
    packType: str(r.pack_type),
    price: num(r.price),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    version: Number(r.version),
    hold: r.hold as Hold,
    payment: r.payment as Payment,
    card: r.card as CardState,
    memo: str(r.memo),
    signature: str(r.signature),
    messageHash: str(r.message_hash),
    blockhash: str(r.blockhash),
    hintSlot: num(r.hint_slot),
    unsignedTx: str(r.unsigned_tx),
    amount: num(r.amount),
    mint: str(r.mint),
    destination: str(r.destination),
    handedAt: num(r.handed_at),
    originSlot: num(r.origin_slot),
    signedTx: str(r.signed_tx),
    acceptedAt: num(r.accepted_at),
    locksWallet: r.holds_lock === 1,
    openFrom: num(r.open_from),
    forwardAttempts: Number(r.forward_attempts),
    forwardNextAt: num(r.forward_next_at),
    forwardDone: r.forward_done === 1,
    seen: r.seen as Seen,
    seenErr: r.seen_err === 1,
    seenContextSlot: num(r.seen_context_slot),
    paidSlot: num(r.paid_slot),
    proofNextAt: num(r.proof_next_at),
    cardAddress: str(r.card_address),
    cardName: str(r.card_name),
    cardImage: str(r.card_image),
    cardRarity: str(r.card_rarity),
    cardInsured: num(r.card_insured),
    openSignature: str(r.open_signature),
    candidateAt: num(r.candidate_at),
    deliveredAt: num(r.delivered_at),
    deliveredSlot: num(r.delivered_slot),
    openAttempts: Number(r.open_attempts),
    openNextAt: num(r.open_next_at),
    openInflightAt: num(r.open_inflight_at),
    openHold: str(r.open_hold),
    overdueAt: num(r.overdue_at),
    resolution: r.resolution as Resolution | null,
    resolutionSignature: str(r.resolution_signature),
    lastError: str(r.last_error),
    openRefusal: str(r.open_refusal),
  };
}

export type PurchaseStore = ReturnType<typeof openPurchaseStore>;

/** The Loan that paid for a pack: its Card and Loan number (a decimal string). */
export type FundedBy = { card: string; loanNumber: string };

export function openPurchaseStore(options: { file: string; network: Network; now?: () => number }) {
  const { network } = options;
  const clock = options.now ?? Date.now;
  const { db, tx } = openRecordFile({ ...purchaseFile, file: options.file, network });

  const all = (sql: string, ...params: SQLInputValue[]) => db.prepare(sql).all(...params) as Row[];
  const one = (sql: string, ...params: SQLInputValue[]) => db.prepare(sql).get(...params) as Row | undefined;
  const run = (sql: string, ...params: SQLInputValue[]) => Number(db.prepare(sql).run(...params).changes);

  const lastEvent = () => Number(one("SELECT max(rowid) AS seq FROM purchase_events")?.seq ?? 0);
  const get = (id: string) => {
    const row = one("SELECT * FROM purchases WHERE id = ?", id);
    return row ? toPurchase(row) : undefined;
  };

  function update(
    id: string,
    set: Record<string, SQLInputValue>,
    where: string,
    cause: string,
    now: number,
    whereParams: SQLInputValue[] = [],
  ): boolean {
    const names = Object.keys(set);
    const sql = `UPDATE purchases SET ${names.map((k) => `${k} = ?`).join(", ")}${names.length ? ", " : ""}version = version + 1, updated_at = ?, cause = ? WHERE id = ? AND (${where})`;
    return run(sql, ...names.map((k) => set[k] as SQLInputValue), now, cause, id, ...whereParams) === 1;
  }

  /** Queues an alert about a Purchase unless one of the same event was ever queued for it: sent once, restarts included. */
  function queueAlertOnce(
    purchaseId: string,
    event: string,
    detail: Record<string, unknown>,
    now: number,
  ): boolean {
    return tx(() => {
      if (one("SELECT 1 AS x FROM pending_alerts WHERE purchase_id = ? AND event = ?", purchaseId, event))
        return false;
      run(
        "INSERT INTO pending_alerts (purchase_id, event, detail, created_at) VALUES (?, ?, ?, ?)",
        purchaseId,
        event,
        JSON.stringify({ purchase: purchaseId, ...detail }),
        now,
      );
      return true;
    });
  }

  const lapse = (now: number) => {
    for (const row of all("SELECT id FROM purchases WHERE hold = 'live' AND handed_at <= ?", now - HOLD_MS)) {
      update(String(row.id), { hold: "lapsed" }, "hold = 'live'", "hold-lapsed", now);
    }
  };

  /**
   * The wallet's payment that stops a new one for `packType`: the one holding the wallet lock, whatever its Pack, or a
   * paid Pack of that type with no Card delivered and no resolution recorded (an adopted payment has no type on record
   * and stops every Pack). Time ends the lock, never the second.
   */
  const unresolvedFor = (wallet: string, packType: string): Purchase | undefined => {
    const row = one(
      `SELECT * FROM purchases WHERE network = ? AND wallet = ? AND (holds_lock = 1
         OR (payment = 'paid' AND card <> 'delivered' AND resolution IS NULL
           AND (pack_type = ? OR pack_type IS NULL)))
       ORDER BY holds_lock DESC, created_at LIMIT 1`,
      network,
      wallet,
      packType,
    );
    return row ? toPurchase(row) : undefined;
  };

  const supersedeOthers = (wallet: string, keep: string, now: number) => {
    for (const other of all(
      "SELECT id FROM purchases WHERE network = ? AND wallet = ? AND id <> ? AND hold IN ('reserving','live')",
      network,
      wallet,
      keep,
    )) {
      update(String(other.id), { hold: "superseded" }, "hold IN ('reserving','live')", "superseded", now);
    }
  };

  tx(() => {
    for (const row of all("SELECT id FROM purchases WHERE hold = 'reserving'")) {
      update(
        String(row.id),
        { hold: "void", last_error: "left half-built by a restart" },
        "hold = 'reserving'",
        "start",
        clock(),
      );
    }
  });
  tx(() => {
    const at = clock();
    for (const row of all(
      "SELECT id FROM purchases WHERE open_inflight_at IS NOT NULL AND card <> 'delivered' AND coalesce(open_next_at, 0) < ?",
      at + UNHEARD_WAIT_MS,
    )) {
      update(
        String(row.id),
        { open_next_at: at + UNHEARD_WAIT_MS },
        "card <> 'delivered'",
        "start-unheard-open",
        at,
      );
    }
  });

  function refusalFor(id: string, now: number): "HOLD_OVER" | "PURCHASE_OPEN" | undefined {
    const p = get(id);
    if (p?.payment !== "unsigned") return undefined;
    if (effectiveHold(p, now) !== "live") return "HOLD_OVER";
    return p.packType !== null && unresolvedFor(p.wallet, p.packType) ? "PURCHASE_OPEN" : undefined;
  }

  /** Runs inside a transaction. `composed` replaces the issued transaction's signature, message, blockhash and slot. */
  function acceptFor(
    id: string,
    signedTx: string,
    signaturesOk: boolean,
    now: number,
    composed?: { signature: string; messageHash: string; blockhash: string; hintSlot: number },
  ): AcceptResult {
    const purchase = get(id);
    if (!purchase) return { kind: "unknown" };
    if (purchase.payment !== "unsigned") return { kind: "known", purchase };
    lapse(now);
    const current = get(purchase.id) as Purchase;
    if (current.hold !== "live") return { kind: "refused", code: "HOLD_OVER", purchase: current };
    if (!signaturesOk) return { kind: "refused", code: "BAD_SIGNATURE", purchase: current };
    if (current.packType !== null && unresolvedFor(current.wallet, current.packType))
      return { kind: "refused", code: "PURCHASE_OPEN", purchase: current };
    update(
      current.id,
      {
        payment: "accepted",
        hold: "used",
        signed_tx: signedTx,
        accepted_at: now,
        open_from: now,
        holds_lock: 1,
        forward_next_at: now,
        proof_next_at: now + PROOF_AFTER_MS,
        open_next_at: now,
        ...(composed
          ? {
              signature: composed.signature,
              message_hash: composed.messageHash,
              blockhash: composed.blockhash,
              hint_slot: composed.hintSlot,
            }
          : {}),
      },
      "hold = 'live' AND payment = 'unsigned'",
      "accept",
      now,
    );
    supersedeOthers(current.wallet, current.id, now);
    return { kind: "accepted", purchase: get(current.id) as Purchase };
  }

  return {
    network,
    get,
    close: () => db.close(),
    unsafeExec: (sql: string) => db.exec(sql),
    seq: () => Number(one("SELECT v FROM meta WHERE k = 'seq'")?.v ?? 0),

    lastEvent,
    // Limit the scan itself, including non-delivery events. The append-only table's
    // integer rowid is already indexed. A restored file can renumber it.
    deliveryEvents(after: number, limit: number) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000)
        throw new RangeError("Invalid event limit");
      const rows = all(
        "SELECT rowid AS seq, purchase_id, cause FROM purchase_events WHERE rowid > ? ORDER BY rowid LIMIT ?",
        after,
        limit,
      );
      return {
        after: Number(rows.at(-1)?.seq ?? after),
        ids: rows.filter((r) => r.cause === "delivered").map((r) => String(r.purchase_id)),
      };
    },
    // Scan by rowid, limiting before filtering so sparse deliveries also cost one page.
    deliveredIds(after: number, limit: number, end?: number) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500)
        throw new RangeError("Invalid sweep limit");
      const until = end ?? Number(one("SELECT max(rowid) AS seq FROM purchases")?.seq ?? 0);
      const cursor = lastEvent();
      const rows = all(
        "SELECT rowid AS seq,id,card FROM purchases WHERE rowid>? AND rowid<=? ORDER BY rowid LIMIT ?",
        after,
        until,
        limit,
      );
      return {
        after: Number(rows.at(-1)?.seq ?? until),
        until,
        cursor,
        ids: rows.filter((r) => r.card === "delivered").map((r) => String(r.id)),
      };
    },

    events(id: string): PurchaseEvent[] {
      return all("SELECT * FROM purchase_events WHERE purchase_id = ? ORDER BY version", id).map((r) => ({
        at: Number(r.at),
        version: Number(r.version),
        hold: r.hold as Hold,
        payment: r.payment as Payment,
        card: r.card as CardState,
        seen: r.seen as Seen,
        cause: String(r.cause),
      }));
    },

    byMessageHash(hash: string) {
      const row = one("SELECT * FROM purchases WHERE message_hash = ?", hash);
      return row ? toPurchase(row) : undefined;
    },

    byMemo(memo: string) {
      const row = one("SELECT * FROM purchases WHERE memo = ?", memo);
      return row ? toPurchase(row) : undefined;
    },

    /**
     * Records a composed payment the finalized chain already holds on its own reservation, which the record still has
     * as unsigned. Its hold may be over: the payment landed, whatever the record says of the hold.
     */
    acceptLanded(
      id: string,
      signedTx: string,
      composed: { signature: string; messageHash: string; blockhash: string; hintSlot: number },
      now: number,
    ): Purchase | undefined {
      return tx(() => {
        if (get(id)?.payment !== "unsigned") return undefined;
        update(
          id,
          {
            payment: "accepted",
            hold: "used",
            signed_tx: signedTx,
            accepted_at: now,
            open_from: now,
            holds_lock: 1,
            forward_done: 1,
            open_next_at: now,
            signature: composed.signature,
            message_hash: composed.messageHash,
            blockhash: composed.blockhash,
            hint_slot: composed.hintSlot,
          },
          "payment = 'unsigned'",
          "adopt",
          now,
        );
        return get(id);
      });
    },

    bySignature(signature: string) {
      const row = one("SELECT * FROM purchases WHERE signature = ?", signature);
      return row ? toPurchase(row) : undefined;
    },

    reserve(input: {
      wallet: string;
      packType: string;
      price: number;
      attempt: string;
      holderHash: string;
      now: number;
    }): ReserveResult {
      return tx(() => {
        const { wallet, holderHash, now } = input;
        lapse(now);
        const same = one(
          "SELECT * FROM purchases WHERE network = ? AND wallet = ? AND holder_hash = ? AND attempt = ?",
          network,
          wallet,
          holderHash,
          input.attempt,
        );
        if (same) {
          const purchase = toPurchase(same);
          if (purchase.hold === "live" && purchase.payment === "unsigned") return { kind: "same", purchase };
          return {
            kind: "refused",
            code: purchase.hold === "reserving" ? "IN_PROGRESS" : "ATTEMPT_OVER",
            purchase,
          };
        }
        const open = unresolvedFor(wallet, input.packType);
        if (open) return { kind: "refused", code: "PURCHASE_OPEN", purchase: open };
        const held = one(
          "SELECT id FROM purchases WHERE network = ? AND wallet = ? AND holder_hash = ? AND hold IN ('reserving','live')",
          network,
          wallet,
          holderHash,
        );
        if (held) return { kind: "refused", code: "HOLD_OPEN" };
        const holds = Number(
          one("SELECT count(*) AS c FROM purchases WHERE hold IN ('reserving','live')")?.c,
        );
        if (holds >= MAX_HOLDS) return { kind: "refused", code: "BUSY" };
        const id = randomBytes(16).toString("hex");
        run(
          `INSERT INTO purchases (id, network, wallet, pack_type, price, attempt, holder_hash, created_at, hold, updated_at, cause)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'reserving', ?, 'reserve')`,
          id,
          network,
          wallet,
          input.packType,
          input.price,
          input.attempt,
          holderHash,
          now,
          now,
        );
        return { kind: "created", purchase: get(id) as Purchase };
      });
    },

    voidHold(id: string, reason: string, now: number): boolean {
      return tx(() => update(id, { hold: "void", last_error: reason }, "hold = 'reserving'", "void", now));
    },

    issue(id: string, issued: Issued, now: number): Purchase | undefined {
      return tx(() => {
        const done = update(
          id,
          {
            hold: "live",
            memo: issued.memo,
            signature: issued.signature,
            message_hash: issued.messageHash,
            blockhash: issued.blockhash,
            hint_slot: issued.hintSlot,
            unsigned_tx: issued.unsignedTx,
            amount: issued.amount,
            mint: issued.mint,
            destination: issued.destination,
            handed_at: now,
          },
          "hold = 'reserving'",
          "issue",
          now,
        );
        return done ? get(id) : undefined;
      });
    },

    cancel(id: string, holderHash: string, now: number): boolean {
      return tx(() => {
        const row = one("SELECT holder_hash FROM purchases WHERE id = ?", id);
        if (!row || row.holder_hash !== holderHash) return false;
        return update(id, { hold: "cancelled" }, "hold = 'live' AND payment = 'unsigned'", "cancel", now);
      });
    },

    acceptRefusal(messageHash: string, now: number): "HOLD_OVER" | "PURCHASE_OPEN" | undefined {
      const row = one("SELECT id FROM purchases WHERE message_hash = ?", messageHash);
      return row ? refusalFor(String(row.id), now) : undefined;
    },

    /** The same question for a payment Kasor composed, which is found by its Purchase and not by its bytes. */
    composedRefusal: refusalFor,

    accept(messageHash: string, signedTx: string, signaturesOk: boolean, now: number): AcceptResult {
      return tx(() => {
        const row = one("SELECT id FROM purchases WHERE message_hash = ?", messageHash);
        return row ? acceptFor(String(row.id), signedTx, signaturesOk, now) : { kind: "unknown" };
      });
    },

    /**
     * Accepts a transaction Kasor composed for this Purchase in place of the one the vault issued. From here on the
     * Purchase is followed under that transaction's signature, message and blockhash.
     */
    acceptComposed(
      id: string,
      signedTx: string,
      composed: { signature: string; messageHash: string; blockhash: string; hintSlot: number },
      now: number,
    ): AcceptResult {
      return tx(() => acceptFor(id, signedTx, true, now, composed));
    },

    observe(id: string, seenNow: Observation, now: number): Purchase | undefined {
      return tx(() => {
        const p = get(id);
        if (!p || p.payment === "paid" || p.payment === "failed") return p;
        if (
          seenNow.seen !== "finalized" &&
          p.seenContextSlot !== null &&
          seenNow.contextSlot < p.seenContextSlot
        )
          return p;
        if (seenNow.seen === "finalized") {
          const set: Record<string, SQLInputValue> = {
            seen: "finalized",
            seen_err: seenNow.err ? 1 : 0,
            seen_context_slot: seenNow.contextSlot,
          };
          if (p.hold === "live") set.hold = "used";
          if (seenNow.err) {
            update(
              id,
              { ...set, payment: "failed", holds_lock: 0 },
              "payment NOT IN ('paid','failed')",
              "chain-failed",
              now,
            );
          } else {
            update(
              id,
              {
                ...set,
                payment: "paid",
                paid_slot: seenNow.slot ?? null,
                open_from: p.openFrom ?? now,
                open_next_at: p.openNextAt ?? now,
              },
              "payment NOT IN ('paid','failed')",
              p.payment === "expired" ? "chain-paid-after-expired" : "chain-paid",
              now,
            );
            if (p.payment === "unsigned") supersedeOthers(p.wallet, id, now);
          }
          return get(id);
        }
        if (p.seen === seenNow.seen && p.seenErr === seenNow.err) return p;
        update(
          id,
          { seen: seenNow.seen, seen_err: seenNow.err ? 1 : 0, seen_context_slot: seenNow.contextSlot },
          "payment NOT IN ('paid','failed')",
          "chain-seen",
          now,
        );
        return get(id);
      });
    },

    expire(id: string, proof: Proof, now: number): boolean {
      return tx(() =>
        update(
          id,
          {
            payment: "expired",
            holds_lock: 0,
            proof_kind: proof.kind,
            proof_origin_slot: proof.originSlot,
            proof_last_slot: proof.lastSlot,
            proof_last_hash: proof.lastHash,
            proof_rpc: proof.rpc,
            forward_done: 1,
          },
          "payment = 'accepted'",
          "expiry-proof",
          now,
        ),
      );
    },

    candidate(
      id: string,
      card: CardInput,
      now: number,
    ): "candidate" | "delivered" | "conflict" | "resolved" | "refused" {
      return tx(() => {
        const p = get(id);
        if (!p) return "refused";
        if (p.card === "delivered") return "delivered";
        if (p.resolution) return "resolved";
        if (p.payment !== "accepted" && p.payment !== "paid") return "refused";
        if (p.card === "candidate" && p.cardAddress !== card.address) {
          update(id, { open_hold: "different-card" }, "card = 'candidate'", "different-card", now);
          return "conflict";
        }
        if (p.card === "candidate" && p.openSignature === card.openSignature) return "candidate";
        update(
          id,
          {
            card: "candidate",
            card_address: card.address,
            card_name: card.name,
            card_image: card.imageUrl ?? null,
            card_rarity: card.rarity ?? null,
            card_insured: card.insuredValue ?? null,
            open_signature: card.openSignature,
            award_json: card.awardJson,
            candidate_at: p.candidateAt ?? now,
            open_inflight_at: null,
          },
          "card <> 'delivered' AND resolution IS NULL",
          "candidate",
          now,
        );
        return "candidate";
      });
    },

    withdrawCandidate(id: string, now: number): boolean {
      return tx(() =>
        update(
          id,
          {
            card: "none",
            card_address: null,
            card_name: null,
            card_image: null,
            card_rarity: null,
            card_insured: null,
            open_signature: null,
            award_json: null,
            candidate_at: null,
            open_next_at: now,
          },
          "card = 'candidate'",
          "candidate-withdrawn",
          now,
        ),
      );
    },

    /** The newest Purchase that delivered this Card: a Card sold back and pulled again belongs to the later one. */
    latestWithCard(card: string): string | undefined {
      const row = one(
        "SELECT id FROM purchases WHERE network = ? AND card_address = ? AND card = 'delivered' ORDER BY created_at DESC, rowid DESC LIMIT 1",
        network,
        card,
      );
      return row ? String(row.id) : undefined;
    },

    deliver(id: string, slot: number, now: number, signature: string): boolean {
      return tx(() =>
        update(
          id,
          { card: "delivered", delivered_slot: slot, delivered_at: now, holds_lock: 0 },
          "card = 'candidate' AND payment = 'paid' AND resolution IS NULL AND open_hold IS NULL AND open_signature = ?",
          "delivered",
          now,
          [signature],
        ),
      );
    },

    markOverdue(now: number): number {
      return tx(() => {
        let count = 0;
        for (const row of all(
          "SELECT id FROM purchases WHERE payment = 'paid' AND card <> 'delivered' AND overdue_at IS NULL AND resolution IS NULL AND created_at < ?",
          now - OVERDUE_MS,
        )) {
          if (
            update(String(row.id), { overdue_at: now, holds_lock: 0 }, "overdue_at IS NULL", "overdue", now)
          ) {
            queueAlertOnce(
              String(row.id),
              "paid-overdue",
              { signature: get(String(row.id))?.signature ?? null },
              now,
            );
            count++;
          }
        }
        return count;
      });
    },

    queueAlertOnce,

    /** Whether one of these alerts was ever stored for the purchase, sent or not. */
    alerted(purchaseId: string, events: readonly string[]): boolean {
      return events.some((event) =>
        one("SELECT 1 AS x FROM pending_alerts WHERE purchase_id = ? AND event = ?", purchaseId, event),
      );
    },

    pendingAlerts(): { id: number; purchaseId: string; event: string; detail: Record<string, unknown> }[] {
      return all("SELECT * FROM pending_alerts WHERE sent_at IS NULL ORDER BY id").map((r) => ({
        id: Number(r.id),
        purchaseId: String(r.purchase_id),
        event: String(r.event),
        detail: JSON.parse(String(r.detail)) as Record<string, unknown>,
      }));
    },

    /** Records the Loan that paid for a purchase; the first record stands. */
    fund(id: string, fundedBy: FundedBy, now: number): void {
      run(
        "INSERT OR IGNORE INTO funded_by (purchase_id, card, loan_number, created_at) VALUES (?, ?, ?, ?)",
        id,
        fundedBy.card,
        fundedBy.loanNumber,
        now,
      );
    },

    fundedBy(id: string): FundedBy | undefined {
      const r = one("SELECT card, loan_number FROM funded_by WHERE purchase_id = ?", id);
      return r ? { card: String(r.card), loanNumber: String(r.loan_number) } : undefined;
    },

    alertSent(id: number, now: number): void {
      run("UPDATE pending_alerts SET sent_at = ? WHERE id = ? AND sent_at IS NULL", now, id);
    },

    resolve(
      id: string,
      resolution:
        | { kind: "refunded"; signature: string; note?: string }
        | { kind: "written-off"; note: string },
      now: number,
    ): boolean {
      return tx(() => {
        const p = get(id);
        if (!p || p.resolution || p.payment !== "paid" || p.card === "delivered") return false;
        if (resolution.kind === "written-off" && (!p.overdueAt || !resolution.note.trim())) return false;
        return update(
          id,
          {
            resolution: resolution.kind,
            resolution_signature: resolution.kind === "refunded" ? resolution.signature : null,
            resolution_note: resolution.note ?? null,
            resolved_at: now,
            holds_lock: 0,
          },
          "resolution IS NULL AND payment = 'paid' AND card <> 'delivered'",
          `resolved-${resolution.kind}`,
          now,
        );
      });
    },

    forwarded(
      id: string,
      outcome: { status?: number; code?: string; signature?: string; nextAt: number | null; done: boolean },
      now: number,
    ): boolean {
      return tx(() => {
        const p = get(id);
        if (!p) return false;
        return update(
          id,
          {
            forward_attempts: p.forwardAttempts + 1,
            forward_next_at: outcome.nextAt,
            forward_done: outcome.done ? 1 : 0,
            forward_status: outcome.status ?? null,
            forward_code: outcome.code ?? null,
            forward_signature: outcome.signature ?? null,
          },
          "1 = 1",
          "forward",
          now,
        );
      });
    },

    openStarted(id: string, now: number): boolean {
      return tx(() => update(id, { open_inflight_at: now }, "card <> 'delivered'", "open-start", now));
    },

    setOrigin(id: string, slot: number, now: number): boolean {
      return tx(() =>
        update(id, { origin_slot: slot }, "payment = 'accepted' AND origin_slot IS NULL", "origin", now),
      );
    },

    /** `refusal`: what the answer refused with, null when it refused nothing; left out when no answer was read. */
    opened(
      id: string,
      outcome: { nextAt: number; error?: string; unheard?: boolean; refusal?: string | null },
      now: number,
    ): boolean {
      return tx(() => {
        const p = get(id);
        if (!p) return false;
        return update(
          id,
          {
            open_attempts: p.openAttempts + 1,
            open_next_at: outcome.nextAt,
            open_inflight_at: outcome.unheard ? p.openInflightAt : null,
            last_error: outcome.error ?? p.lastError,
            open_refusal: outcome.refusal === undefined ? p.openRefusal : outcome.refusal,
          },
          "1 = 1",
          "open-try",
          now,
        );
      });
    },

    holdOpening(id: string, reason: string, now: number): boolean {
      return tx(() => update(id, { open_hold: reason }, "open_hold IS NULL", "open-hold", now));
    },

    releaseOpening(id: string, now: number): boolean {
      return tx(() => update(id, { open_hold: null }, "open_hold IS NOT NULL", "open-release", now));
    },

    proofTried(id: string, nextAt: number, error: string | undefined, now: number): boolean {
      return tx(() =>
        update(
          id,
          { proof_next_at: nextAt, last_error: error ?? null },
          "payment = 'accepted'",
          "proof-try",
          now,
        ),
      );
    },

    urgentSignatures(): { id: string; signature: string; kind: "payment" | "delivery" }[] {
      return [
        ...all(
          "SELECT id, signature FROM purchases WHERE payment = 'accepted' ORDER BY accepted_at, rowid",
        ).map((r) => ({
          id: String(r.id),
          signature: String(r.signature),
          kind: "payment" as const,
        })),
        ...all(
          "SELECT id, open_signature FROM purchases WHERE card = 'candidate' ORDER BY candidate_at, rowid",
        ).map((r) => ({
          id: String(r.id),
          signature: String(r.open_signature),
          kind: "delivery" as const,
        })),
      ];
    },

    idleSignatures(since: number): { id: string; signature: string; endedAt: number }[] {
      return all(
        `SELECT id, signature, coalesce(handed_at, created_at) AS t FROM purchases
         WHERE signature IS NOT NULL AND payment IN ('unsigned','expired') AND created_at >= ? ORDER BY created_at DESC`,
        since,
      ).map((r) => ({ id: String(r.id), signature: String(r.signature), endedAt: Number(r.t) }));
    },

    count: () => Number(one("SELECT count(*) AS c FROM purchases")?.c ?? 0),

    /** Every pack paid for, oldest first: the operator's sales. */
    paid(): Purchase[] {
      return all("SELECT * FROM purchases WHERE payment = 'paid' ORDER BY created_at, rowid").map(toPurchase);
    },

    startedSince(since: number): number {
      return Number(one("SELECT count(*) AS c FROM purchases WHERE created_at >= ?", since)?.c ?? 0);
    },

    needingOrigin(): Purchase[] {
      return all(
        "SELECT * FROM purchases WHERE payment = 'accepted' AND origin_slot IS NULL ORDER BY accepted_at, rowid",
      ).map(toPurchase);
    },

    /**
     * Records a refund Kasor proved itself, only while no Card is on its way: none chosen, none delivered, no open call in
     * flight. A transaction already recorded as another purchase's refund, or that is another purchase's payment, is
     * taken.
     */
    refundedByVault(id: string, signature: string, now: number): "recorded" | "card" | "taken" | "resolved" {
      return tx(() => {
        const p = get(id);
        if (!p || p.resolution || p.payment !== "paid") return "resolved";
        if (p.card !== "none" || p.openInflightAt !== null) return "card";
        if (
          one(
            "SELECT 1 AS x FROM purchases WHERE resolution_signature = ? OR signature = ?",
            signature,
            signature,
          )
        )
          return "taken";
        return update(
          id,
          {
            resolution: "refunded",
            resolution_signature: signature,
            resolution_note: "pack status and chain",
            resolved_at: now,
            holds_lock: 0,
          },
          "resolution IS NULL AND payment = 'paid' AND card = 'none' AND open_inflight_at IS NULL",
          "resolved-refunded",
          now,
        )
          ? "recorded"
          : "card";
      });
    },

    /** Paid Packs with no Card that Collector Crypt may have refunded by now, oldest first. */
    refundCandidates(now: number): Purchase[] {
      return all(
        `SELECT * FROM purchases WHERE payment = 'paid' AND card = 'none' AND resolution IS NULL
           AND open_inflight_at IS NULL AND memo IS NOT NULL AND signature IS NOT NULL AND paid_slot IS NOT NULL
           AND amount IS NOT NULL AND mint IS NOT NULL AND created_at <= ? AND created_at > ?
         ORDER BY created_at, rowid`,
        now - REFUND_FROM_MS,
        now - REFUND_BY_MS - REFUND_ASKED_FOR_MS,
      ).map(toPurchase);
    },

    unfinished(): Purchase[] {
      return all(
        `SELECT * FROM purchases WHERE payment = 'accepted'
         OR (payment = 'paid' AND card <> 'delivered' AND resolution IS NULL) ORDER BY created_at, rowid`,
      ).map(toPurchase);
    },

    dueForward(now: number): Purchase[] {
      return all(
        "SELECT * FROM purchases WHERE payment = 'accepted' AND forward_done = 0 AND forward_next_at <= ? ORDER BY accepted_at, rowid",
        now,
      ).map(toPurchase);
    },

    dueOpen(now: number): Purchase[] {
      return all(
        `SELECT * FROM purchases WHERE payment IN ('accepted','paid') AND card <> 'delivered' AND resolution IS NULL
         AND open_hold IS NULL AND open_next_at <= ? AND open_from >= ? ORDER BY open_from, rowid`,
        now,
        now - OPEN_FOR_MS,
      ).map(toPurchase);
    },

    dueProof(now: number): Purchase[] {
      return all(
        "SELECT * FROM purchases WHERE payment = 'accepted' AND origin_slot IS NOT NULL AND proof_next_at <= ? ORDER BY proof_next_at, accepted_at, rowid",
        now,
      ).map(toPurchase);
    },

    listForWallet(
      wallet: string,
      options: { now: number; windowMs: number; limit: number; before?: { deliveredAt: number; id: string } },
    ): { seq: number; purchases: Purchase[]; next?: { deliveredAt: number; id: string } } {
      return tx(() => {
        const open = options.before
          ? []
          : all(
              `SELECT * FROM purchases WHERE network = ? AND wallet = ? AND card <> 'delivered'
               AND (payment = 'accepted' OR payment = 'paid') ORDER BY holds_lock DESC, created_at DESC`,
              network,
              wallet,
            );
        const before = options.before ?? { deliveredAt: Number.MAX_SAFE_INTEGER, id: "" };
        const cards = all(
          `SELECT * FROM purchases WHERE network = ? AND wallet = ? AND card = 'delivered' AND delivered_at >= ?
           AND (delivered_at < ? OR (delivered_at = ? AND id < ?)) ORDER BY delivered_at DESC, id DESC LIMIT ?`,
          network,
          wallet,
          options.now - options.windowMs,
          before.deliveredAt,
          before.deliveredAt,
          before.id || "￿",
          options.limit + 1,
        );
        const page = cards.slice(0, options.limit).map(toPurchase);
        const last = page.at(-1);
        return {
          seq: Number(one("SELECT v FROM meta WHERE k = 'seq'")?.v ?? 0),
          purchases: [...open.map(toPurchase), ...page],
          next:
            cards.length > options.limit && last
              ? { deliveredAt: last.deliveredAt ?? 0, id: last.id }
              : undefined,
        };
      });
    },

    adopt(
      payment: {
        wallet: string;
        memo: string;
        signature: string;
        messageHash: string;
        blockhash: string;
        amount: number;
        mint: string;
        destination: string;
        slot: number;
        createdAt: number;
        signedTx: string;
      },
      now: number,
    ): Purchase {
      return tx(() => {
        const id = randomBytes(16).toString("hex");
        run(
          `INSERT INTO purchases (id, network, wallet, created_at, hold, payment, memo, signature, message_hash, blockhash,
             amount, mint, destination, signed_tx, seen, paid_slot, open_from, open_next_at, forward_done, updated_at, cause)
           VALUES (?, ?, ?, ?, 'void', 'paid', ?, ?, ?, ?, ?, ?, ?, ?, 'finalized', ?, ?, ?, 1, ?, 'adopted')`,
          id,
          network,
          payment.wallet,
          payment.createdAt,
          payment.memo,
          payment.signature,
          payment.messageHash,
          payment.blockhash,
          payment.amount,
          payment.mint,
          payment.destination,
          payment.signedTx,
          payment.slot,
          now,
          now,
          now,
        );
        return get(id) as Purchase;
      });
    },

    commandResult(id: string): string | undefined {
      const seen = one("SELECT result FROM admin_commands WHERE id = ?", id);
      return seen ? String(seen.result) : undefined;
    },

    command(id: string, now: number, apply: () => string): { result: string; replay: boolean } {
      const seen = one("SELECT result FROM admin_commands WHERE id = ?", id);
      if (seen) return { result: String(seen.result), replay: true };
      return tx(() => {
        const result = apply();
        run("INSERT INTO admin_commands (id, at, result) VALUES (?, ?, ?)", id, now, result);
        return { result, replay: false };
      });
    },

    backup(dest: string): void {
      db.prepare("VACUUM INTO ?").run(dest);
    },
  };
}
