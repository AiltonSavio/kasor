import type { DatabaseSync } from "node:sqlite";
import { matchesSchema, networkGuard } from "../recordStamp";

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

const alerts =
  "CREATE TABLE IF NOT EXISTS pending_alerts (id INTEGER PRIMARY KEY AUTOINCREMENT, purchase_id TEXT NOT NULL, event TEXT NOT NULL, detail TEXT NOT NULL, created_at INTEGER NOT NULL, sent_at INTEGER);";
const funding =
  "CREATE TABLE IF NOT EXISTS funded_by (purchase_id TEXT PRIMARY KEY, card TEXT NOT NULL, loan_number TEXT NOT NULL, created_at INTEGER NOT NULL);";
const delivered =
  "CREATE INDEX IF NOT EXISTS delivered_cards ON purchases (network, card_address, created_at) WHERE card = 'delivered';";
const additions = alerts + funding + delivered;
/** Schema 2: what Collector Crypt's last open answer refused with (`PACK_NOT_COVERED`). */
const TO_V2 = "ALTER TABLE purchases ADD COLUMN open_refusal TEXT;";
/**
 * Schema 3: a payment Kasor composed for a Purchase (a swap in front of the Pack's payment) is a transaction of its own.
 * It takes the place of the issued one's signature, message, blockhash and slot once, in the write that accepts it. The
 * memo, the amount, the mint, the destination and the issued bytes stay fixed.
 */
const TO_V3 = `DROP TRIGGER issued_is_fixed;
CREATE TRIGGER issued_is_fixed BEFORE UPDATE ON purchases
WHEN OLD.memo IS NOT NULL AND (NEW.memo IS NOT OLD.memo
  OR NEW.unsigned_tx IS NOT OLD.unsigned_tx OR NEW.amount IS NOT OLD.amount OR NEW.mint IS NOT OLD.mint
  OR NEW.destination IS NOT OLD.destination OR NEW.handed_at IS NOT OLD.handed_at
  OR ((NEW.signature IS NOT OLD.signature OR NEW.message_hash IS NOT OLD.message_hash
      OR NEW.blockhash IS NOT OLD.blockhash OR NEW.hint_slot IS NOT OLD.hint_slot)
    AND NOT (OLD.payment = 'unsigned' AND NEW.payment = 'accepted' AND NEW.signed_tx IS NOT NULL
      AND NEW.signature IS NOT NULL AND NEW.message_hash IS NOT NULL AND NEW.blockhash IS NOT NULL
      AND NEW.hint_slot IS NOT NULL)))
BEGIN SELECT RAISE(ABORT, 'the issued transaction is fixed'); END;`;
const sales =
  "CREATE TABLE issued_sales (message_hash TEXT PRIMARY KEY, wallet TEXT NOT NULL, card TEXT NOT NULL, issued_at INTEGER NOT NULL);";

// All these catalogs shipped with user_version 1. A file created with issued_sales
// keeps that table across subsequent opens, including its recorded sales.
const previousProof = TRIGGERS.replace(" OR NEW.proof_origin_slot IS NULL", "");
const firstTriggers = previousProof.replace(
  /CREATE TRIGGER (?:rows_start_unsigned_or_adopted|signed_bytes_are_fixed|lock_released_only_when_finished) [^;]+; END;/g,
  "",
);
const earlier = [firstTriggers, previousProof, TRIGGERS, TRIGGERS + alerts, TRIGGERS + alerts + funding];

function base(db: DatabaseSync) {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE name='issued_sales'").get() ? TABLES + sales : TABLES;
}

function complete(db: DatabaseSync) {
  return matchesSchema(db, base(db) + TRIGGERS + additions);
}

function second(db: DatabaseSync) {
  return matchesSchema(db, base(db) + TRIGGERS + additions + TO_V2);
}

function current(db: DatabaseSync) {
  return matchesSchema(db, base(db) + TRIGGERS + additions + TO_V2 + TO_V3);
}

export const purchaseFile = {
  name: "purchase",
  exclusive: true,
  pragmas: "PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;",
  migrations: [
    (db: DatabaseSync) => db.exec(TABLES + TRIGGERS + additions + TO_V2 + TO_V3),
    (db: DatabaseSync) => db.exec(TO_V2),
    (db: DatabaseSync) => db.exec(TO_V3),
  ] as const,

  validate(db: DatabaseSync, version: number) {
    if (version === 3) {
      if (current(db)) return;
      throw new Error("The purchase file does not match schema 3");
    }
    if (version === 2) {
      if (second(db)) return;
      throw new Error("The purchase file does not match schema 2");
    }
    if (complete(db)) return;
    const tables = base(db);
    const candidates = tables === TABLES ? earlier : earlier.filter((sql) => sql !== previousProof);
    if (matchesSchema(db, ...candidates.map((sql) => tables + sql))) return;
    const triggers = new Set(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type='trigger'")
        .all()
        .map((row) => row.name),
    );
    const missing = Array.from(TRIGGERS.matchAll(/CREATE TRIGGER (\w+)/g), (match) => match[1]).filter(
      (name) => !triggers.has(name),
    );
    const reason = missing.length ? `: missing trigger ${missing.join(", ")}` : "";
    throw new Error(`The purchase file does not match schema 1${reason}`);
  },
  adoptV1: {
    complete,
    prepare(db: DatabaseSync) {
      for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='trigger'").all())
        db.exec(`DROP TRIGGER "${name}"`);
      db.exec(TRIGGERS + additions);
    },
  },
  otherNetwork: networkGuard("purchase", "purchases", 2),
};
