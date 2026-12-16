import { DatabaseSync } from "node:sqlite";

import { loadFixture } from "./recordBackups";

// Frozen from origin/main (b445b646), independent of the store under test.
const TO_V6 = `
ALTER TABLE sessions ADD COLUMN look TEXT CHECK (look IS NULL OR kind = 'app');
CREATE TABLE look_images (hash TEXT PRIMARY KEY, data TEXT NOT NULL, created_at INTEGER NOT NULL);
DROP TRIGGER sessions_terms_fixed;
CREATE TRIGGER sessions_terms_fixed BEFORE UPDATE OF network, kind, app, reference, return_url, wallet, source,
  page_id, page_revision, packs, always_sell, deposit_token, created_at, look ON sessions
WHEN NEW.network IS NOT OLD.network OR NEW.kind IS NOT OLD.kind OR NEW.app IS NOT OLD.app
  OR NEW.reference IS NOT OLD.reference OR NEW.return_url IS NOT OLD.return_url OR NEW.wallet IS NOT OLD.wallet
  OR NEW.source IS NOT OLD.source OR NEW.page_id IS NOT OLD.page_id OR NEW.page_revision IS NOT OLD.page_revision
  OR NEW.packs IS NOT OLD.packs OR NEW.always_sell IS NOT OLD.always_sell
  OR NEW.deposit_token IS NOT OLD.deposit_token OR NEW.created_at IS NOT OLD.created_at
  OR NEW.look IS NOT OLD.look
BEGIN SELECT RAISE(ABORT, 'a checkout session keeps what it was opened with'); END;
`;

export function loadMainCheckout(file: string) {
  loadFixture(file, "checkout-v5");
  const db = new DatabaseSync(file);
  try {
    db.exec(`BEGIN; ${TO_V6} PRAGMA user_version = 6; COMMIT;`);
  } finally {
    db.close();
  }
}

const SCHEMA_VERSION = 6;
const V4_COLUMNS =
  "id, network, kind, app, reference, return_url, wallet, source, page_id, page_revision, packs, always_sell, " +
  "deposit_token, created_at, updated_at, revision, purchase_id, pack_fee_bps, ended, ended_at, sale_signature, " +
  "sale_amount, sale_slot, pending_sale, pending_sale_valid_until, continued_in, claimed_at, swap_signature, " +
  "swap_mint, swap_amount, swap_decimals, swap_issued, pending_swap, pending_swap_valid_until, pending_swap_bytes, " +
  "swap_unverified, secret_hash, usdc_kept_at";
export function lastReaderBeforeStamp(options: { file: string }) {
  const db = new DatabaseSync(options.file, { readBigInts: true });
  db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
  const version = Number((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
  try {
    if (version < SCHEMA_VERSION) throw new Error("Expected a completed rollback to v6");
    else if (version > SCHEMA_VERSION)
      throw new Error(`checkout file has schema ${version}, not ${SCHEMA_VERSION}`);
    db.prepare("SELECT signature, session, role FROM chain_signatures LIMIT 0").all();
    db.prepare(
      "SELECT session, purchase_id, bound_at, pack_fee_bps, fee_owner FROM session_purchases LIMIT 0",
    ).all();
    return db.prepare(`SELECT ${V4_COLUMNS}, fee_owner, look FROM sessions WHERE network = ?`).all("devnet");
  } finally {
    db.close();
  }
}
