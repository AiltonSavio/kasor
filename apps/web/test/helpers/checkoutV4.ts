/** A version-4 checkout file exactly as the one-transaction sale release wrote it. */
export const V4 = `
CREATE TABLE sessions (
  id TEXT PRIMARY KEY, network TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('app','public')),
  app TEXT, reference TEXT, return_url TEXT, wallet TEXT,
  source TEXT NOT NULL CHECK (source IN ('app','direct','page','button')),
  page_id TEXT, page_revision INTEGER, packs TEXT NOT NULL, always_sell INTEGER NOT NULL, deposit_token TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 0,
  purchase_id TEXT, pack_fee_bps INTEGER, ended TEXT CHECK (ended IN ('sold','kept','abandoned')),
  ended_at INTEGER, sale_signature TEXT UNIQUE, sale_amount INTEGER, sale_slot INTEGER, pending_sale TEXT,
  pending_sale_valid_until INTEGER, continued_in TEXT, claimed_at INTEGER, swap_signature TEXT, swap_mint TEXT,
  swap_amount TEXT, swap_decimals INTEGER, swap_issued TEXT, pending_swap TEXT, pending_swap_valid_until INTEGER,
  pending_swap_bytes TEXT, swap_unverified TEXT, secret_hash TEXT, usdc_kept_at INTEGER,
  CHECK ((kind = 'app') = (secret_hash IS NULL)),
  CHECK ((kind = 'app') = (app IS NOT NULL AND return_url IS NOT NULL AND source = 'app' AND wallet IS NULL)),
  CHECK (kind = 'app' OR (app IS NULL AND return_url IS NULL AND reference IS NULL AND claimed_at IS NULL
    AND continued_in IS NULL AND pack_fee_bps IS NULL AND wallet IS NOT NULL AND source <> 'app')),
  CHECK ((page_id IS NULL) = (page_revision IS NULL)),
  CHECK ((source IN ('page','button')) = (page_id IS NOT NULL))
);
CREATE UNIQUE INDEX one_session_per_purchase ON sessions (purchase_id) WHERE purchase_id IS NOT NULL;
CREATE UNIQUE INDEX one_session_per_swap ON sessions (swap_signature) WHERE swap_signature IS NOT NULL;
CREATE INDEX sessions_by_app ON sessions (app, created_at) WHERE kind = 'app';
CREATE INDEX sessions_by_wallet ON sessions (wallet, created_at) WHERE kind = 'public';
CREATE TABLE chain_signatures (
  signature TEXT PRIMARY KEY, session TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('sale','swap'))
);
CREATE TABLE session_purchases (
  session TEXT NOT NULL, purchase_id TEXT NOT NULL UNIQUE, bound_at INTEGER NOT NULL,
  PRIMARY KEY (session, purchase_id)
);
CREATE TRIGGER purchase_bound AFTER UPDATE OF purchase_id ON sessions
WHEN NEW.purchase_id IS NOT NULL AND NEW.purchase_id IS NOT OLD.purchase_id
BEGIN INSERT INTO session_purchases (session, purchase_id, bound_at) VALUES (NEW.id, NEW.purchase_id, NEW.updated_at); END;
CREATE TRIGGER sessions_terms_fixed BEFORE UPDATE OF network, kind, app, reference, return_url, wallet, source,
  page_id, page_revision, packs, always_sell, deposit_token, created_at ON sessions
WHEN NEW.network IS NOT OLD.network OR NEW.kind IS NOT OLD.kind OR NEW.app IS NOT OLD.app
  OR NEW.reference IS NOT OLD.reference OR NEW.return_url IS NOT OLD.return_url OR NEW.wallet IS NOT OLD.wallet
  OR NEW.source IS NOT OLD.source OR NEW.page_id IS NOT OLD.page_id OR NEW.page_revision IS NOT OLD.page_revision
  OR NEW.packs IS NOT OLD.packs OR NEW.always_sell IS NOT OLD.always_sell
  OR NEW.deposit_token IS NOT OLD.deposit_token OR NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT, 'a checkout session keeps what it was opened with'); END;
CREATE TRIGGER sale_signature_once AFTER UPDATE OF sale_signature ON sessions
WHEN NEW.sale_signature IS NOT NULL AND NEW.sale_signature IS NOT OLD.sale_signature
BEGIN INSERT INTO chain_signatures (signature, session, role) VALUES (NEW.sale_signature, NEW.id, 'sale'); END;
CREATE TRIGGER swap_signature_once AFTER UPDATE OF swap_signature ON sessions
WHEN NEW.swap_signature IS NOT NULL AND NEW.swap_signature IS NOT OLD.swap_signature
  AND NEW.swap_signature IS NOT NEW.sale_signature
BEGIN INSERT INTO chain_signatures (signature, session, role) VALUES (NEW.swap_signature, NEW.id, 'swap'); END;
`;

/** The same file one version earlier: a swap's signature was always recorded as its own use. */
export const V3 = V4.replace("\n  AND NEW.swap_signature IS NOT NEW.sale_signature", "");
