import { DatabaseSync } from "node:sqlite";

// Frozen from checkout/store.ts at a5521a0a. Only the existing v5 read path applies after rollback.
const SCHEMA_VERSION = 5;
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
    if (version < SCHEMA_VERSION) throw new Error("Expected a completed rollback to v5");
    else if (version > SCHEMA_VERSION)
      throw new Error(`checkout file has schema ${version}, not ${SCHEMA_VERSION}`);
    db.prepare("SELECT signature, session, role FROM chain_signatures LIMIT 0").all();
    db.prepare(
      "SELECT session, purchase_id, bound_at, pack_fee_bps, fee_owner FROM session_purchases LIMIT 0",
    ).all();
    return db.prepare(`SELECT ${V4_COLUMNS}, fee_owner FROM sessions WHERE network = ?`).all("devnet");
  } finally {
    db.close();
  }
}
