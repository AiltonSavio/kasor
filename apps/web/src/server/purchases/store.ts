// The Purchase record (ticket 61): one SQLite file per network, owned by one process. A Purchase carries three facts that
// each only move forward (the Hold, the Payment, the Card); the triggers in TRIGGERS refuse every other move, so no caller
// can write a state the design does not allow. Every method is one synchronous transaction.
import { randomBytes } from "node:crypto";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { Network } from "@/lib/config";

/** A Hold is usable for this long after its bytes were handed out. It never decides whether a payment happened. */
export const HOLD_MS = 120_000;
/** A paid Purchase with no delivered Card stops locking the wallet this long after it was made. */
export const OVERDUE_MS = (2 * 60 + 15) * 60_000;
/** Holds that may exist at once, across all wallets, counting those still being built. */
export const MAX_HOLDS = 50;
/** A paid pack is asked for this long after its payment; after that only a person can resolve it. */
export const OPEN_FOR_MS = 7 * 86_400_000;
/** An `openPack` call that may have reached Collector Crypt unheard is not repeated for this long. */
export const UNHEARD_WAIT_MS = 30_000;
/** The first Expiry proof is tried this long after acceptance. */
export const PROOF_AFTER_MS = 150_000;

const SCHEMA_VERSION = 1;

export type Hold = "reserving" | "live" | "used" | "cancelled" | "lapsed" | "superseded" | "void";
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

const TABLES = `
CREATE TABLE meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL);
INSERT INTO meta VALUES ('seq', 0);

CREATE TABLE purchases (
  id TEXT PRIMARY KEY,
  network TEXT NOT NULL,
  wallet TEXT NOT NULL,
  pack_type TEXT,
  price INTEGER,
  attempt TEXT,
  holder_hash TEXT,
  created_at INTEGER NOT NULL,
  hold TEXT NOT NULL CHECK (hold IN ('reserving','live','used','cancelled','lapsed','superseded','void')),
  payment TEXT NOT NULL DEFAULT 'unsigned' CHECK (payment IN ('unsigned','accepted','paid','failed','expired')),
  card TEXT NOT NULL DEFAULT 'none' CHECK (card IN ('none','candidate','delivered')),
  memo TEXT UNIQUE,
  signature TEXT UNIQUE,
  message_hash TEXT UNIQUE,
  blockhash TEXT,
  hint_slot INTEGER,
  unsigned_tx TEXT,
  amount INTEGER,
  mint TEXT,
  destination TEXT,
  handed_at INTEGER,
  origin_slot INTEGER,
  signed_tx TEXT,
  accepted_at INTEGER,
  holds_lock INTEGER NOT NULL DEFAULT 0 CHECK (holds_lock IN (0, 1)),
  open_from INTEGER,
  forward_attempts INTEGER NOT NULL DEFAULT 0,
  forward_next_at INTEGER,
  forward_done INTEGER NOT NULL DEFAULT 0,
  forward_status INTEGER,
  forward_code TEXT,
  forward_signature TEXT,
  seen TEXT NOT NULL DEFAULT 'none' CHECK (seen IN ('none','processed','confirmed','finalized')),
  seen_err INTEGER NOT NULL DEFAULT 0,
  seen_context_slot INTEGER,
  paid_slot INTEGER,
  proof_kind TEXT CHECK (proof_kind IN ('run','orphan')),
  proof_origin_slot INTEGER,
  proof_last_slot INTEGER,
  proof_last_hash TEXT,
  proof_rpc TEXT,
  proof_next_at INTEGER,
  card_address TEXT,
  card_name TEXT,
  card_image TEXT,
  card_rarity TEXT,
  card_insured REAL,
  open_signature TEXT UNIQUE,
  award_json TEXT,
  candidate_at INTEGER,
  delivered_at INTEGER,
  delivered_slot INTEGER,
  open_attempts INTEGER NOT NULL DEFAULT 0,
  open_next_at INTEGER,
  open_inflight_at INTEGER,
  open_hold TEXT,
  overdue_at INTEGER,
  resolution TEXT CHECK (resolution IN ('refunded','written-off')),
  resolution_signature TEXT UNIQUE,
  resolution_note TEXT,
  resolved_at INTEGER,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL,
  cause TEXT NOT NULL,
  last_error TEXT
);
CREATE UNIQUE INDEX one_attempt ON purchases (network, wallet, holder_hash, attempt) WHERE attempt IS NOT NULL;
CREATE UNIQUE INDEX one_hold_per_browser ON purchases (network, wallet, holder_hash) WHERE hold IN ('reserving','live');
CREATE UNIQUE INDEX one_wallet_lock ON purchases (network, wallet) WHERE holds_lock = 1;
CREATE INDEX by_wallet ON purchases (network, wallet, created_at);

CREATE TABLE purchase_events (
  purchase_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  version INTEGER NOT NULL,
  hold TEXT NOT NULL,
  payment TEXT NOT NULL,
  card TEXT NOT NULL,
  seen TEXT NOT NULL,
  seen_err INTEGER NOT NULL,
  cause TEXT NOT NULL
);
CREATE INDEX events_by_purchase ON purchase_events (purchase_id, version);

CREATE TABLE admin_commands (id TEXT PRIMARY KEY, at INTEGER NOT NULL, result TEXT NOT NULL);

`;

/** The rules, installed afresh at every open: they are code, and a file made by older code gets today's rules. */
const TRIGGERS = `
CREATE TRIGGER purchases_never_deleted BEFORE DELETE ON purchases
BEGIN SELECT RAISE(ABORT, 'purchases are never deleted'); END;
CREATE TRIGGER events_never_deleted BEFORE DELETE ON purchase_events
BEGIN SELECT RAISE(ABORT, 'events are never deleted'); END;
CREATE TRIGGER events_never_changed BEFORE UPDATE ON purchase_events
BEGIN SELECT RAISE(ABORT, 'events are never changed'); END;

CREATE TRIGGER rows_start_unsigned_or_adopted BEFORE INSERT ON purchases
WHEN NOT ((NEW.hold = 'reserving' AND NEW.payment = 'unsigned' AND NEW.card = 'none' AND NEW.holds_lock = 0)
  OR (NEW.hold = 'void' AND NEW.payment = 'paid' AND NEW.card = 'none' AND NEW.holds_lock = 0
    AND NEW.signed_tx IS NOT NULL AND NEW.signature IS NOT NULL AND NEW.memo IS NOT NULL))
BEGIN SELECT RAISE(ABORT, 'insert only a new reservation or an adopted payment'); END;

CREATE TRIGGER signed_bytes_are_fixed BEFORE UPDATE ON purchases
WHEN OLD.signed_tx IS NOT NULL AND NEW.signed_tx IS NOT OLD.signed_tx
BEGIN SELECT RAISE(ABORT, 'signed bytes are fixed'); END;

CREATE TRIGGER version_counts_every_write BEFORE UPDATE ON purchases
WHEN NEW.version <> OLD.version + 1
BEGIN SELECT RAISE(ABORT, 'every write raises version by one'); END;

CREATE TRIGGER identity_is_fixed BEFORE UPDATE ON purchases
WHEN NEW.id IS NOT OLD.id OR NEW.network IS NOT OLD.network OR NEW.wallet IS NOT OLD.wallet
  OR NEW.created_at IS NOT OLD.created_at OR NEW.attempt IS NOT OLD.attempt OR NEW.holder_hash IS NOT OLD.holder_hash
BEGIN SELECT RAISE(ABORT, 'the identity of a purchase is fixed'); END;

CREATE TRIGGER issued_is_fixed BEFORE UPDATE ON purchases
WHEN OLD.memo IS NOT NULL AND (NEW.memo IS NOT OLD.memo OR NEW.signature IS NOT OLD.signature
  OR NEW.message_hash IS NOT OLD.message_hash OR NEW.blockhash IS NOT OLD.blockhash OR NEW.hint_slot IS NOT OLD.hint_slot
  OR NEW.unsigned_tx IS NOT OLD.unsigned_tx OR NEW.amount IS NOT OLD.amount OR NEW.mint IS NOT OLD.mint
  OR NEW.destination IS NOT OLD.destination OR NEW.handed_at IS NOT OLD.handed_at)
BEGIN SELECT RAISE(ABORT, 'the issued transaction is fixed'); END;

CREATE TRIGGER hold_moves BEFORE UPDATE ON purchases
WHEN NEW.hold <> OLD.hold AND NOT (
  (OLD.hold = 'reserving' AND NEW.hold IN ('live','void','superseded'))
  OR (OLD.hold = 'live' AND NEW.hold IN ('used','cancelled','lapsed','superseded')))
BEGIN SELECT RAISE(ABORT, 'hold cannot move that way'); END;

CREATE TRIGGER live_hold_is_issued BEFORE UPDATE ON purchases
WHEN NEW.hold = 'live' AND (NEW.memo IS NULL OR NEW.signature IS NULL OR NEW.message_hash IS NULL OR NEW.unsigned_tx IS NULL
  OR NEW.amount IS NULL OR NEW.handed_at IS NULL)
BEGIN SELECT RAISE(ABORT, 'a live hold needs its issued transaction'); END;

CREATE TRIGGER payment_moves BEFORE UPDATE ON purchases
WHEN NEW.payment <> OLD.payment AND NOT (
  (OLD.payment = 'unsigned' AND NEW.payment IN ('accepted','paid','failed'))
  OR (OLD.payment = 'accepted' AND NEW.payment IN ('paid','failed','expired'))
  OR (OLD.payment = 'expired' AND NEW.payment IN ('paid','failed')))
BEGIN SELECT RAISE(ABORT, 'payment cannot move that way'); END;

CREATE TRIGGER accepted_holds_signed_bytes BEFORE UPDATE ON purchases
WHEN NEW.payment = 'accepted' AND OLD.payment <> 'accepted'
  AND NOT (OLD.hold = 'live' AND NEW.hold = 'used' AND NEW.signed_tx IS NOT NULL AND NEW.holds_lock = 1
    AND NEW.accepted_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'accepted payment needs a live hold, signed bytes and the wallet lock'); END;

CREATE TRIGGER expired_needs_proof BEFORE UPDATE ON purchases
WHEN NEW.payment = 'expired' AND (NEW.proof_kind IS NULL OR NEW.proof_origin_slot IS NULL OR NEW.proof_last_slot IS NULL
  OR NEW.proof_last_hash IS NULL OR NEW.proof_rpc IS NULL)
BEGIN SELECT RAISE(ABORT, 'expired needs a proof'); END;

CREATE TRIGGER lock_only_by_acceptance BEFORE UPDATE ON purchases
WHEN NEW.holds_lock = 1 AND (
  (OLD.holds_lock = 0 AND NOT (OLD.payment = 'unsigned' AND NEW.payment = 'accepted'))
  OR NEW.payment NOT IN ('accepted','paid') OR NEW.card = 'delivered' OR NEW.overdue_at IS NOT NULL
  OR NEW.resolution IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'the wallet lock is taken by acceptance and released when the purchase is finished'); END;

CREATE TRIGGER lock_released_only_when_finished BEFORE UPDATE ON purchases
WHEN OLD.holds_lock = 1 AND NEW.holds_lock = 0 AND NOT (
  NEW.payment IN ('failed','expired') OR NEW.card = 'delivered' OR NEW.overdue_at IS NOT NULL OR NEW.resolution IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'the wallet lock is released only when the purchase is finished'); END;

CREATE TRIGGER card_moves BEFORE UPDATE ON purchases
WHEN NEW.card <> OLD.card AND NOT (
  (OLD.card = 'none' AND NEW.card = 'candidate') OR (OLD.card = 'candidate' AND NEW.card = 'delivered')
  OR (OLD.card = 'candidate' AND NEW.card = 'none' AND NEW.open_signature IS NULL AND NEW.card_address IS NULL))
BEGIN SELECT RAISE(ABORT, 'card cannot move that way'); END;

CREATE TRIGGER candidate_is_verified BEFORE UPDATE ON purchases
WHEN NEW.card = 'candidate' AND (OLD.card = 'none' OR NEW.open_signature IS NOT OLD.open_signature)
  AND (NEW.card_address IS NULL OR NEW.open_signature IS NULL OR NEW.card_name IS NULL
    OR NEW.payment NOT IN ('accepted','paid') OR NEW.resolution IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'a candidate card needs its delivery and an open payment'); END;

CREATE TRIGGER delivered_needs_payment BEFORE UPDATE ON purchases
WHEN NEW.card = 'delivered' AND OLD.card <> 'delivered'
  AND (NEW.payment <> 'paid' OR NEW.resolution IS NOT NULL OR NEW.delivered_slot IS NULL OR NEW.delivered_at IS NULL)
BEGIN SELECT RAISE(ABORT, 'delivered needs a paid payment and no resolution'); END;

CREATE TRIGGER delivered_is_fixed BEFORE UPDATE ON purchases
WHEN OLD.card = 'delivered' AND (NEW.card_address IS NOT OLD.card_address OR NEW.open_signature IS NOT OLD.open_signature
  OR NEW.card_name IS NOT OLD.card_name OR NEW.delivered_slot IS NOT OLD.delivered_slot
  OR NEW.delivered_at IS NOT OLD.delivered_at OR NEW.award_json IS NOT OLD.award_json)
BEGIN SELECT RAISE(ABORT, 'a delivered card is fixed'); END;

CREATE TRIGGER resolution_rules BEFORE UPDATE ON purchases
WHEN NEW.resolution IS NOT OLD.resolution AND NOT (
  OLD.resolution IS NULL AND NEW.payment = 'paid' AND NEW.card <> 'delivered' AND NEW.resolved_at IS NOT NULL
  AND ((NEW.resolution = 'refunded' AND NEW.resolution_signature IS NOT NULL)
    OR (NEW.resolution = 'written-off' AND NEW.overdue_at IS NOT NULL AND length(coalesce(NEW.resolution_note, '')) > 0)))
BEGIN SELECT RAISE(ABORT, 'resolution is for a paid, undelivered purchase, with its evidence, once'); END;

CREATE TRIGGER purchase_inserted AFTER INSERT ON purchases
BEGIN
  INSERT INTO purchase_events VALUES (NEW.id, NEW.updated_at, NEW.version, NEW.hold, NEW.payment, NEW.card, NEW.seen, NEW.seen_err, NEW.cause);
  UPDATE meta SET v = v + 1 WHERE k = 'seq';
END;
CREATE TRIGGER purchase_updated AFTER UPDATE ON purchases
BEGIN
  INSERT INTO purchase_events VALUES (NEW.id, NEW.updated_at, NEW.version, NEW.hold, NEW.payment, NEW.card, NEW.seen, NEW.seen_err, NEW.cause);
  UPDATE meta SET v = v + 1 WHERE k = 'seq';
END;
`;

type Row = Record<string, string | number | null>;

function toPurchase(r: Row): Purchase {
  const s = (k: string) => (r[k] === null || r[k] === undefined ? null : String(r[k]));
  const num = (k: string) => (r[k] === null || r[k] === undefined ? null : Number(r[k]));
  return {
    id: String(r.id),
    network: r.network as Network,
    wallet: String(r.wallet),
    packType: s("pack_type"),
    price: num("price"),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    version: Number(r.version),
    hold: r.hold as Hold,
    payment: r.payment as Payment,
    card: r.card as CardState,
    memo: s("memo"),
    signature: s("signature"),
    messageHash: s("message_hash"),
    blockhash: s("blockhash"),
    hintSlot: num("hint_slot"),
    unsignedTx: s("unsigned_tx"),
    amount: num("amount"),
    mint: s("mint"),
    destination: s("destination"),
    handedAt: num("handed_at"),
    originSlot: num("origin_slot"),
    signedTx: s("signed_tx"),
    acceptedAt: num("accepted_at"),
    locksWallet: r.holds_lock === 1,
    openFrom: num("open_from"),
    forwardAttempts: Number(r.forward_attempts),
    forwardNextAt: num("forward_next_at"),
    forwardDone: r.forward_done === 1,
    seen: r.seen as Seen,
    seenErr: r.seen_err === 1,
    seenContextSlot: num("seen_context_slot"),
    paidSlot: num("paid_slot"),
    proofNextAt: num("proof_next_at"),
    cardAddress: s("card_address"),
    cardName: s("card_name"),
    cardImage: s("card_image"),
    cardRarity: s("card_rarity"),
    cardInsured: num("card_insured"),
    openSignature: s("open_signature"),
    candidateAt: num("candidate_at"),
    deliveredAt: num("delivered_at"),
    deliveredSlot: num("delivered_slot"),
    openAttempts: Number(r.open_attempts),
    openNextAt: num("open_next_at"),
    openInflightAt: num("open_inflight_at"),
    openHold: s("open_hold"),
    overdueAt: num("overdue_at"),
    resolution: r.resolution as Resolution | null,
    resolutionSignature: s("resolution_signature"),
    lastError: s("last_error"),
  };
}

export type PurchaseStore = ReturnType<typeof openPurchaseStore>;

/**
 * Opens the file, takes it for this process alone and proves that with a write. Throws when another process holds it,
 * when it was written by newer code, or when it holds another network's Purchases: the caller then sells no packs.
 */
export function openPurchaseStore(options: { file: string; network: Network; now?: () => number }) {
  const { network } = options;
  const clock = options.now ?? Date.now;
  const db = new DatabaseSync(options.file);
  try {
    db.exec("PRAGMA locking_mode = EXCLUSIVE; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;");
    const version = Number(
      (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version,
    );
    if (version > SCHEMA_VERSION)
      throw new Error(`the purchase file was written by newer code (version ${version})`);
    db.exec("BEGIN EXCLUSIVE");
    if (version === 0) db.exec(`${TABLES}; PRAGMA user_version = ${SCHEMA_VERSION};`);
    for (const row of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all() as {
      name: string;
    }[]) {
      db.exec(`DROP TRIGGER "${row.name}"`);
    }
    db.exec(TRIGGERS);
    // Alerts that must reach a person are written with the change that causes them and kept until sent.
    db.exec(
      "CREATE TABLE IF NOT EXISTS pending_alerts (id INTEGER PRIMARY KEY AUTOINCREMENT, purchase_id TEXT NOT NULL, event TEXT NOT NULL, detail TEXT NOT NULL, created_at INTEGER NOT NULL, sent_at INTEGER)",
    );
    db.exec("COMMIT");
    const other = db.prepare("SELECT network FROM purchases WHERE network <> ? LIMIT 1").get(network) as
      | { network: string }
      | undefined;
    if (other)
      throw new Error(`the purchase file holds ${other.network} purchases, this server is ${network}`);
  } catch (error) {
    db.close();
    throw error;
  }

  const all = (sql: string, ...params: SQLInputValue[]) => db.prepare(sql).all(...params) as Row[];
  const one = (sql: string, ...params: SQLInputValue[]) => db.prepare(sql).get(...params) as Row | undefined;
  const run = (sql: string, ...params: SQLInputValue[]) => Number(db.prepare(sql).run(...params).changes);

  function tx<T>(body: () => T): T {
    if (db.isTransaction) return body();
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = body();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  const get = (id: string) => {
    const row = one("SELECT * FROM purchases WHERE id = ?", id);
    return row ? toPurchase(row) : undefined;
  };

  /** One conditional update: the fields, the version and the cause, only while `where` still holds. */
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

  const lapse = (now: number) => {
    for (const row of all("SELECT id FROM purchases WHERE hold = 'live' AND handed_at <= ?", now - HOLD_MS)) {
      update(String(row.id), { hold: "lapsed" }, "hold = 'live'", "hold-lapsed", now);
    }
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

  // A Hold left half-built by a crash: no bytes ever left the server for it.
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
  // An `openPack` call that was in flight when the process died may have awarded unheard: it is not repeated at once.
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

  return {
    network,
    get,
    close: () => db.close(),
    /** For tests of the triggers only. */
    unsafeExec: (sql: string) => db.exec(sql),
    seq: () => Number(one("SELECT v FROM meta WHERE k = 'seq'")?.v ?? 0),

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

    bySignature(signature: string) {
      const row = one("SELECT * FROM purchases WHERE signature = ?", signature);
      return row ? toPurchase(row) : undefined;
    },

    /** Step 2 of a reservation: everything that can refuse it, then the row, in one transaction. */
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
        const lock = one(
          "SELECT * FROM purchases WHERE network = ? AND wallet = ? AND holds_lock = 1",
          network,
          wallet,
        );
        if (lock) return { kind: "refused", code: "PURCHASE_OPEN", purchase: toPurchase(lock) };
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

    /** Ends a Hold that never got its bytes: Collector Crypt refused, a check failed, the store could not write. */
    voidHold(id: string, reason: string, now: number): boolean {
      return tx(() => update(id, { hold: "void", last_error: reason }, "hold = 'reserving'", "void", now));
    },

    /**
     * The Hold goes live with its checked transaction. Undefined when the Hold ended meanwhile: then no bytes may leave
     * the server.
     */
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

    /**
     * Why these bytes would be refused right now, or undefined when `accept` would take them. Read-only, and synchronous:
     * a caller that goes straight on to `accept` with nothing awaited in between gets the same answer from it.
     */
    acceptRefusal(messageHash: string, now: number): "HOLD_OVER" | "PURCHASE_OPEN" | undefined {
      const row = one("SELECT * FROM purchases WHERE message_hash = ?", messageHash);
      if (!row) return undefined;
      const p = toPurchase(row);
      if (p.payment !== "unsigned") return undefined;
      if (p.hold !== "live" || (p.handedAt ?? 0) <= now - HOLD_MS) return "HOLD_OVER";
      const lock = one(
        "SELECT id FROM purchases WHERE network = ? AND wallet = ? AND holds_lock = 1",
        network,
        p.wallet,
      );
      return lock ? "PURCHASE_OPEN" : undefined;
    },

    /**
     * Signed bytes arrive. One transaction decides: a replay gets the truth, a first acceptance takes the Wallet lock and
     * ends every other Hold of the wallet, anything else is refused and nothing is written.
     */
    accept(messageHash: string, signedTx: string, signaturesOk: boolean, now: number): AcceptResult {
      return tx(() => {
        const row = one("SELECT * FROM purchases WHERE message_hash = ?", messageHash);
        if (!row) return { kind: "unknown" };
        const purchase = toPurchase(row);
        if (purchase.payment !== "unsigned") return { kind: "known", purchase };
        lapse(now);
        const current = get(purchase.id) as Purchase;
        if (current.hold !== "live") return { kind: "refused", code: "HOLD_OVER", purchase: current };
        if (!signaturesOk) return { kind: "refused", code: "BAD_SIGNATURE", purchase: current };
        const lock = one(
          "SELECT id FROM purchases WHERE network = ? AND wallet = ? AND holds_lock = 1",
          network,
          current.wallet,
        );
        if (lock) return { kind: "refused", code: "PURCHASE_OPEN", purchase: current };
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
          },
          "hold = 'live' AND payment = 'unsigned'",
          "accept",
          now,
        );
        supersedeOthers(current.wallet, current.id, now);
        return { kind: "accepted", purchase: get(current.id) as Purchase };
      });
    },

    /** One read of the chain for the payment's signature. Only `finalized` is final; an older view is ignored. */
    observe(id: string, seenNow: Observation, now: number): Purchase | undefined {
      return tx(() => {
        const p = get(id);
        if (!p || p.payment === "paid" || p.payment === "failed") return p;
        // a finalized fact is final whatever view it came from; only provisional views are ordered by their slot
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
            // the wallet has paid for this pack, by whatever road: its other Holds end, as they do on acceptance.
            // A payment that failed ends nothing: the wallet's other approvals are still good.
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

    /** The Expiry proof completed: the payment did not land and cannot. */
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

    /** A delivery verified on chain at `confirmed`: the Card is a candidate. A different Card stops automatic opening. */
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

    /** The candidate's sending transaction is no longer on chain (its fork lost): the Card is withdrawn and asked for again. */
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

    /** The candidate's sending transaction is finalized and the Payment is paid. */
    deliver(id: string, slot: number, now: number, signature: string): boolean {
      // only the delivery that was read and checked: a newer candidate, or a disputed one, is not made final by it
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

    /** Paid, unopened and older than 2 h 15 min: the lock goes, the payment stays. */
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
            // in the same transaction as the flag: a process that dies before sending it still has it to send
            const p = get(String(row.id));
            run(
              "INSERT INTO pending_alerts (purchase_id, event, detail, created_at) VALUES (?, 'paid-overdue', ?, ?)",
              String(row.id),
              JSON.stringify({ purchase: String(row.id), signature: p?.signature ?? null }),
              now,
            );
            count++;
          }
        }
        return count;
      });
    },

    /** Alerts written with their cause and not yet sent, oldest first. */
    pendingAlerts(): { id: number; purchaseId: string; event: string; detail: Record<string, unknown> }[] {
      return all("SELECT * FROM pending_alerts WHERE sent_at IS NULL ORDER BY id").map((r) => ({
        id: Number(r.id),
        purchaseId: String(r.purchase_id),
        event: String(r.event),
        detail: JSON.parse(String(r.detail)) as Record<string, unknown>,
      }));
    },

    alertSent(id: number, now: number): void {
      run("UPDATE pending_alerts SET sent_at = ? WHERE id = ? AND sent_at IS NULL", now, id);
    },

    /** The operator's verdict on a paid Purchase Collector Crypt did not open. */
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

    /** One forward attempt's outcome. */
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

    /** Written before each `openPack` call: if no answer is ever stored, the award may exist unheard. */
    openStarted(id: string, now: number): boolean {
      return tx(() => update(id, { open_inflight_at: now }, "card <> 'delivered'", "open-start", now));
    },

    /** The block whose hash the payment names, found on the confirmed chain just after acceptance. */
    setOrigin(id: string, slot: number, now: number): boolean {
      return tx(() => update(id, { origin_slot: slot }, "origin_slot IS NULL", "origin", now));
    },

    /** One `openPack` try that gave no Card: when to ask again. */
    opened(id: string, outcome: { nextAt: number; error?: string; unheard?: boolean }, now: number): boolean {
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

    /** The operator has looked: automatic handling of this Purchase's Card may go on. */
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

    /** Signatures the chain reader must read every tick: payments in flight, then candidates' deliveries. */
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

    /** Issued payments nobody submitted through us (or proven expired), newest first: read in turn, a page a tick. */
    idleSignatures(since: number): { id: string; signature: string; endedAt: number }[] {
      return all(
        `SELECT id, signature, coalesce(handed_at, created_at) AS t FROM purchases
         WHERE signature IS NOT NULL AND payment IN ('unsigned','expired') AND created_at >= ? ORDER BY created_at DESC`,
        since,
      ).map((r) => ({ id: String(r.id), signature: String(r.signature), endedAt: Number(r.t) }));
    },

    count: () => Number(one("SELECT count(*) AS c FROM purchases")?.c ?? 0),

    /** How many Purchases were started since `since`: unsigned Holds included, which is what a flood would grow. */
    startedSince(since: number): number {
      return Number(one("SELECT count(*) AS c FROM purchases WHERE created_at >= ?", since)?.c ?? 0);
    },

    /** Accepted payments whose origin block has not been found yet. */
    needingOrigin(): Purchase[] {
      return all(
        "SELECT * FROM purchases WHERE payment = 'accepted' AND origin_slot IS NULL ORDER BY accepted_at, rowid",
      ).map(toPurchase);
    },

    /** Every Purchase that still waits for something: a verdict on its payment, or its Card. */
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
        "SELECT * FROM purchases WHERE payment = 'accepted' AND proof_next_at <= ? ORDER BY accepted_at, rowid",
        now,
      ).map(toPurchase);
    },

    /**
     * What the wallet signed for: the lock holder and every paid, unopened Purchase first, at any age; then Cards
     * delivered within `windowMs`, newest first, `limit` a page.
     */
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

    /**
     * A finalized pack payment found on chain that the server never recorded: a paid Purchase with no Hold, no Wallet lock
     * and no pack type, due for opening now.
     */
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

    /** The result of an operator command already applied, if it was. */
    commandResult(id: string): string | undefined {
      const seen = one("SELECT result FROM admin_commands WHERE id = ?", id);
      return seen ? String(seen.result) : undefined;
    },

    /**
     * An operator command, applied once: its id and result are written with the change it makes. A command seen before
     * returns its first result and changes nothing.
     */
    command(id: string, now: number, apply: () => string): { result: string; replay: boolean } {
      const seen = one("SELECT result FROM admin_commands WHERE id = ?", id);
      if (seen) return { result: String(seen.result), replay: true };
      return tx(() => {
        const result = apply();
        run("INSERT INTO admin_commands (id, at, result) VALUES (?, ?, ?)", id, now, result);
        return { result, replay: false };
      });
    },

    /** A whole, consistent copy through this connection, rows still in the write-ahead log included. */
    backup(dest: string): void {
      db.prepare("VACUUM INTO ?").run(dest);
    },
  };
}
