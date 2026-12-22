import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { CheckoutColors, CheckoutLook } from "@kasor/checkout";
import type { RehearsedSwap } from "@/lib/checkout/session";
import { rehearsedSwap, rehearses } from "@/lib/checkout/swapMode";
import type { Network } from "@/lib/config";
import { big, num, openRecordFile, type Row, str } from "../recordFile";
import { applicationId, matchesSchema, networkGuard, stamp } from "../recordStamp";

export type Ending = "sold" | "kept" | "abandoned";

/** A checkout a sale may still end: one not ended, or a Player's own token checkout that ended kept (`sellable`). */
const SELLABLE =
  "(ended IS NULL OR (ended = 'kept' AND kind = 'public' AND deposit_token IS NOT NULL)) AND swap_unverified IS NULL";

/** Who opened a public session, as the opener said: a label for the creator's report, never a permission. */
export type PublicSource = "direct" | "page" | "button";

/** A sale the window reported, or a swap the server sent, before the chain showed it: read again until it is decided. */
export type Pending = {
  signature: string;
  /** The transaction's last valid block height: once the chain passes it unseen, the attempt is over. Unknown for a reported sale. */
  validUntil: bigint | null;
  /** The signed transaction (base64), kept for a swap so the server can send the same bytes again while they can land. */
  bytes: string | null;
};

/** The current Purchase identifies the Player even when the session has several historical bindings. */
export type IssueContext = {
  purchaseId: string | null;
  wallet: string;
  card: string | null;
  destination: string | null;
};

/** The hash is enough to verify a signature. Reuse also needs the unsigned bytes and their terms. */
export type IssuedSwap = {
  approval?: { id: string; handedAt: number; required?: boolean };
  context?: IssueContext;
  offer?: { transaction: string; outAmount: string; impact: number; feeLamports: number };
  /** SHA-256 (hex) of the transaction's message. */
  messageHash: string;
  validUntil: bigint;
  /** USDC base units in: always the whole sale. */
  inAmount: bigint;
  /** The least of the destination token the quote promises, in its base units. */
  minOut: bigint;
  issuedAt: number;
  /**
   * Set when the issued transaction also sells the Card (`saleSwapBytes`): the sale and its swap are one signature.
   * `quoteExpiresAt` is when Collector Crypt's Quote inside it runs out, in Unix seconds.
   */
  sale?: { quoteExpiresAt: number; usdcOnly?: true };
};

/** A swap that landed but whose proof failed: kept as evidence, and no new swap is offered while it stands. */
export type UnverifiedSwap = { signature: string; reason: string };

/** The sale's USDC swapped into the destination token: what the Player's wallet received. */
export type Swap = { signature: string; mint: string; amount: bigint; decimals: number };

type SessionBase = {
  id: string;
  network: Network;
  packs: string[];
  /** The token the sale is swapped into: an App's deposit token, or a public session's destination. Null means USDC. */
  depositToken: string | null;
  createdAt: number;
  updatedAt: number;
  /** Goes up by one on every write; a write names the revision it read, so two requests cannot both make it. */
  revision: number;
  purchaseId: string | null;
  ended: Ending | null;
  endedAt: number | null;
  saleSignature: string | null;
  saleAmount: bigint | null;
  /** The sale's slot, so a swap can be placed after it. Unknown for sales recorded before ADR 0016. */
  saleSlot: bigint | null;
  pendingSale: (Pending & { forToken?: boolean }) | null;
  rehearsalPending?: true;
  rehearsedSwap?: RehearsedSwap;
  swap: Swap | null;
  issuedSwap: IssuedSwap | null;
  pendingSwap: Pending | null;
  unverifiedSwap: UnverifiedSwap | null;
};

/**
 * A look as a session keeps it: every colour as it was at opening (a look's own, else the registration's), and each
 * image by the SHA-256 it is kept under, so a session opened with the same image as many others stores it once.
 */
export type StoredLook = {
  colors: CheckoutColors;
  packImage?: string;
  cardBack?: string;
  ribbon: NonNullable<CheckoutLook["ribbon"]>;
  reveal: NonNullable<CheckoutLook["reveal"]>;
};

/** One App's checkout: the App opened it with its key, and only that key reads its receipt. */
export type AppSession = SessionBase & {
  kind: "app";
  app: string;
  reference: string | null;
  returnUrl: string;
  look: StoredLook | null;
  /** Kasor's Pack Fee in basis points when the pack was reserved: the app's share is half of it. */
  packFeeBps: number | null;
  continuedIn: string | null;
  claimedAt: number | null;
};

/** A Player's own checkout for a token they chose, directly or through a community page: no App, no key, no receipt. */
export type PublicSession = SessionBase & {
  kind: "public";
  wallet: string;
  source: PublicSource;
  page: { id: string; revision: number } | null;
  /** SHA-256 (hex) of the secret the opener holds; Keep and swaps need the secret. */
  secretHash: string;
  /** When the Player chose to keep the sale's USDC: no longer listed as waiting, and a swap can still be asked for. */
  usdcKeptAt: number | null;
};

/** One checkout session as stored. What the purchase did is not copied here: it is read from the purchase record. */
export type StoredSession = AppSession | PublicSession;

/** The Pack Fee in basis points when a pack was reserved from a published page, and the page's owner then. */
export type OwnerFee = { packFeeBps: number; owner: string };
/** What one payout transaction paid one wallet, in USDC base units. */
export type Payout = { signature: string; payee: string; amount: bigint; slot: bigint; recordedAt: number };
/** One Purchase an App session was bound to. */
export type AppPurchase = {
  session: AppSession;
  purchaseId: string;
  /** The Pack Fee the rip was bound at; null for one bound before the fee record. */
  packFeeBps: number | null;
};

/** One purchase a public session reserved, with the share recorded for it, if any. */
export type BoundPurchase = {
  session: PublicSession;
  purchase: string;
  boundAt: number;
  fee: OwnerFee | null;
};

/** Version 2: the app's deposit token, the Pack Fee a rip was recorded at, and the swap into the deposit token. */
const TO_V2 = `
ALTER TABLE sessions ADD COLUMN deposit_token TEXT;
ALTER TABLE sessions ADD COLUMN pack_fee_bps INTEGER;
ALTER TABLE sessions ADD COLUMN swap_signature TEXT;
ALTER TABLE sessions ADD COLUMN swap_mint TEXT;
ALTER TABLE sessions ADD COLUMN swap_amount TEXT;
ALTER TABLE sessions ADD COLUMN swap_decimals INTEGER;
CREATE UNIQUE INDEX one_session_per_swap ON sessions (swap_signature) WHERE swap_signature IS NOT NULL;
`;

/** Version 3 (ADR 0016): App and public sessions, fixed opening terms, a revision per write, one use per signature. */
const SESSIONS_TABLE = (name: string, fee: string, publicFee = "") => `
CREATE TABLE ${name} (
  id TEXT PRIMARY KEY,
  network TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('app','public')),
  app TEXT,
  reference TEXT,
  return_url TEXT,
  wallet TEXT,
  source TEXT NOT NULL CHECK (source IN ('app','direct','page','button')),
  page_id TEXT,
  page_revision INTEGER,
  packs TEXT NOT NULL,
  always_sell INTEGER NOT NULL,
  deposit_token TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  purchase_id TEXT,
  pack_fee_bps INTEGER,
  ended TEXT CHECK (ended IN ('sold','kept','abandoned')),
  ended_at INTEGER,
  sale_signature TEXT UNIQUE,
  sale_amount INTEGER,
  sale_slot INTEGER,
  pending_sale TEXT,
  pending_sale_valid_until INTEGER,
  continued_in TEXT,
  claimed_at INTEGER,
  swap_signature TEXT,
  swap_mint TEXT,
  swap_amount TEXT,
  swap_decimals INTEGER,
  swap_issued TEXT,
  pending_swap TEXT,
  pending_swap_valid_until INTEGER,
  pending_swap_bytes TEXT,
  swap_unverified TEXT,
  secret_hash TEXT,
  usdc_kept_at INTEGER,
  ${fee}
  CHECK ((kind = 'app') = (secret_hash IS NULL)),
  CHECK ((kind = 'app') = (app IS NOT NULL AND return_url IS NOT NULL AND source = 'app' AND wallet IS NULL)),
  CHECK (kind = 'app' OR (app IS NULL AND return_url IS NULL AND reference IS NULL AND claimed_at IS NULL
    AND continued_in IS NULL ${publicFee}AND wallet IS NOT NULL AND source <> 'app')),
  CHECK ((page_id IS NULL) = (page_revision IS NULL)),
  CHECK ((source IN ('page','button')) = (page_id IS NOT NULL))
);
`;

/** Until version 5 a public session recorded no Pack Fee. */
const V3_FEE = "CHECK (kind = 'app' OR pack_fee_bps IS NULL),";
/**
 * Version 5: a public session opened from a published page records the Pack Fee and the page's owner at the
 * reservation, who is owed a share of it. A session with no page, and every App session, names no owner.
 */
const V5_FEE = `fee_owner TEXT,
  CHECK (fee_owner IS NULL OR (kind = 'public' AND page_id IS NOT NULL)),
  CHECK (kind = 'app' OR ((pack_fee_bps IS NULL) = (fee_owner IS NULL))),`;

const SESSION_INDEXES = `
CREATE UNIQUE INDEX one_session_per_purchase ON sessions (purchase_id) WHERE purchase_id IS NOT NULL;
CREATE UNIQUE INDEX one_session_per_swap ON sessions (swap_signature) WHERE swap_signature IS NOT NULL;
CREATE INDEX sessions_by_app ON sessions (app, created_at) WHERE kind = 'app';
CREATE INDEX sessions_by_wallet ON sessions (wallet, created_at) WHERE kind = 'public';
`;

/** The triggers a rebuilt sessions table needs again: dropping the table drops them. */
const SESSION_TRIGGERS = `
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
`;

const V3_SWAP_ONCE = `
CREATE TRIGGER swap_signature_once AFTER UPDATE OF swap_signature ON sessions
WHEN NEW.swap_signature IS NOT NULL AND NEW.swap_signature IS NOT OLD.swap_signature
BEGIN INSERT INTO chain_signatures (signature, session, role) VALUES (NEW.swap_signature, NEW.id, 'swap'); END;
`;

const V3_REST = `
${SESSION_INDEXES}
CREATE TABLE chain_signatures (
  signature TEXT PRIMARY KEY,
  session TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('sale','swap'))
);
CREATE TABLE session_purchases (
  session TEXT NOT NULL,
  purchase_id TEXT NOT NULL UNIQUE,
  bound_at INTEGER NOT NULL,
  PRIMARY KEY (session, purchase_id)
);
${SESSION_TRIGGERS}
${V3_SWAP_ONCE}`;

/**
 * Version 4: one transaction may be both a session's sale and its swap (a sale built with its swap behind it). The
 * sale's row of `chain_signatures` already keeps every other session from using it, so the swap adds none.
 */
const V4_SWAP_ONCE = `
CREATE TRIGGER swap_signature_once AFTER UPDATE OF swap_signature ON sessions
WHEN NEW.swap_signature IS NOT NULL AND NEW.swap_signature IS NOT OLD.swap_signature
  AND NEW.swap_signature IS NOT NEW.sale_signature
BEGIN INSERT INTO chain_signatures (signature, session, role) VALUES (NEW.swap_signature, NEW.id, 'swap'); END;
`;

const TO_V4 = `
DROP TRIGGER swap_signature_once;
${V4_SWAP_ONCE}
`;

const V4_COLUMNS =
  "id, network, kind, app, reference, return_url, wallet, source, page_id, page_revision, packs, always_sell, " +
  "deposit_token, created_at, updated_at, revision, purchase_id, pack_fee_bps, ended, ended_at, sale_signature, " +
  "sale_amount, sale_slot, pending_sale, pending_sale_valid_until, continued_in, claimed_at, swap_signature, " +
  "swap_mint, swap_amount, swap_decimals, swap_issued, pending_swap, pending_swap_valid_until, pending_swap_bytes, " +
  "swap_unverified, secret_hash, usdc_kept_at";

/**
 * Version 5 keeps the fee with each reserved purchase, not only with the session: a session may hold a second purchase
 * after its first expired, and the first may still be paid late, to the owner it was reserved under.
 */
const V5_PURCHASES = `
ALTER TABLE session_purchases ADD COLUMN pack_fee_bps INTEGER;
ALTER TABLE session_purchases ADD COLUMN fee_owner TEXT;
DROP TRIGGER purchase_bound;
CREATE TRIGGER purchase_bound AFTER UPDATE OF purchase_id ON sessions
WHEN NEW.purchase_id IS NOT NULL AND NEW.purchase_id IS NOT OLD.purchase_id
BEGIN INSERT INTO session_purchases (session, purchase_id, bound_at, pack_fee_bps, fee_owner)
  VALUES (NEW.id, NEW.purchase_id, NEW.updated_at, NEW.pack_fee_bps, NEW.fee_owner); END;
CREATE INDEX purchases_by_fee_owner ON session_purchases (fee_owner) WHERE fee_owner IS NOT NULL;
`;

/** Version 5 rebuilds the sessions table, as SQLite cannot change a CHECK; every row is copied as it stands. */
const TO_V5 = `
${SESSIONS_TABLE("sessions_v5", V5_FEE)}
INSERT INTO sessions_v5 (${V4_COLUMNS}) SELECT ${V4_COLUMNS} FROM sessions ORDER BY rowid;
DROP TABLE sessions;
ALTER TABLE sessions_v5 RENAME TO sessions;
${SESSION_INDEXES}
${SESSION_TRIGGERS}
${V4_SWAP_ONCE}
${V5_PURCHASES}
`;

const V2_COLUMNS =
  "id, network, app, reference, return_url, packs, always_sell, created_at, updated_at, purchase_id, ended, ended_at, " +
  "sale_signature, sale_amount, pending_sale, continued_in, claimed_at, deposit_token, pack_fee_bps, swap_signature, " +
  "swap_mint, swap_amount, swap_decimals";

const TO_V3 = `
${SESSIONS_TABLE("sessions_v3", V3_FEE)}
INSERT INTO sessions_v3 (${V2_COLUMNS}, kind, source)
  SELECT ${V2_COLUMNS}, 'app', 'app' FROM sessions;
DROP TABLE sessions;
ALTER TABLE sessions_v3 RENAME TO sessions;
${V3_REST}
INSERT INTO chain_signatures (signature, session, role)
  SELECT sale_signature, id, 'sale' FROM sessions WHERE sale_signature IS NOT NULL;
INSERT INTO chain_signatures (signature, session, role)
  SELECT swap_signature, id, 'swap' FROM sessions WHERE swap_signature IS NOT NULL;
INSERT INTO session_purchases (session, purchase_id, bound_at)
  SELECT id, purchase_id, updated_at FROM sessions WHERE purchase_id IS NOT NULL;
`;

const pending = (
  signature: SQLInputValue,
  validUntil: SQLInputValue,
  bytes?: SQLInputValue,
): Pending | null =>
  signature === null || signature === undefined
    ? null
    : { signature: String(signature), validUntil: big(validUntil), bytes: str(bytes ?? null) };
const fromJson = <T>(v: SQLInputValue, revive: (raw: Record<string, unknown>) => T): T | null =>
  v === null || v === undefined ? null : revive(JSON.parse(String(v)) as Record<string, unknown>);
const issuedOf = (raw: Record<string, unknown>): IssuedSwap => ({
  ...(raw.approval ? { approval: raw.approval as IssuedSwap["approval"] } : {}),
  ...(raw.context ? { context: raw.context as IssueContext } : {}),
  ...(raw.offer ? { offer: raw.offer as IssuedSwap["offer"] } : {}),
  messageHash: String(raw.messageHash),
  validUntil: BigInt(String(raw.validUntil)),
  inAmount: BigInt(String(raw.inAmount)),
  minOut: BigInt(String(raw.minOut)),
  issuedAt: Number(raw.issuedAt),
  ...(raw.sale
    ? {
        sale: {
          quoteExpiresAt: Number((raw.sale as { quoteExpiresAt: unknown }).quoteExpiresAt),
          ...((raw.sale as { usdcOnly?: boolean }).usdcOnly === true ? { usdcOnly: true as const } : {}),
        },
      }
    : {}),
});
const issuedJson = (i: IssuedSwap) =>
  JSON.stringify({
    ...i,
    validUntil: String(i.validUntil),
    inAmount: String(i.inAmount),
    minOut: String(i.minOut),
  });

function toSession(r: Row): StoredSession {
  const base: SessionBase = {
    id: String(r.id),
    network: r.network as Network,
    packs: JSON.parse(String(r.packs)) as string[],
    depositToken: str(r.deposit_token),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    revision: Number(r.revision),
    purchaseId: str(r.purchase_id),
    ended: str(r.ended) as Ending | null,
    endedAt: num(r.ended_at),
    saleSignature: str(r.sale_signature),
    saleAmount: big(r.sale_amount),
    saleSlot: big(r.sale_slot),
    pendingSale:
      r.pending_sale && r.swap_mint
        ? {
            signature: String(r.pending_sale),
            validUntil: big(r.pending_sale_valid_until),
            bytes: null,
            forToken: true,
          }
        : pending(r.pending_sale, r.pending_sale_valid_until),
    rehearsalPending:
      r.ended === "sold" &&
      !r.swap_signature &&
      r.swap_mint &&
      r.swap_amount === null &&
      rehearses(r.network as Network)
        ? true
        : undefined,
    rehearsedSwap:
      !r.swap_signature && r.swap_mint && r.swap_amount
        ? rehearsedSwap(r.network as Network, {
            mint: String(r.swap_mint),
            amount: String(r.swap_amount),
            decimals: Number(r.swap_decimals),
          })
        : undefined,
    swap:
      r.swap_signature === null || r.swap_signature === undefined
        ? null
        : {
            signature: String(r.swap_signature),
            mint: String(r.swap_mint),
            amount: BigInt(r.swap_amount as string),
            decimals: Number(r.swap_decimals),
          },
    issuedSwap: fromJson(r.swap_issued, issuedOf),
    pendingSwap: pending(r.pending_swap, r.pending_swap_valid_until, r.pending_swap_bytes),
    unverifiedSwap: fromJson(r.swap_unverified, (u) => ({
      signature: String(u.signature),
      reason: String(u.reason),
    })),
  };
  if (r.kind === "public")
    return {
      ...base,
      kind: "public",
      wallet: String(r.wallet),
      source: r.source as PublicSource,
      page: r.page_id === null ? null : { id: String(r.page_id), revision: Number(r.page_revision) },
      secretHash: String(r.secret_hash),
      usdcKeptAt: num(r.usdc_kept_at),
    };
  return {
    ...base,
    kind: "app",
    app: String(r.app),
    reference: str(r.reference),
    returnUrl: String(r.return_url),
    look: fromJson(r.look, (l) => l as StoredLook),
    packFeeBps: num(r.pack_fee_bps),
    continuedIn: str(r.continued_in),
    claimedAt: num(r.claimed_at),
  };
}

function checkSignatures(db: DatabaseSync): void {
  const twice = db
    .prepare(
      `SELECT sale_signature AS signature FROM sessions WHERE sale_signature IS NOT NULL
       AND sale_signature IN (SELECT swap_signature FROM sessions WHERE swap_signature IS NOT NULL) LIMIT 1`,
    )
    .get() as { signature: string } | undefined;
  if (twice)
    throw new Error(
      `checkout file: transaction ${twice.signature} is one session's sale and another's swap; resolve it by hand before version 3`,
    );
}

function migrateToV3(db: DatabaseSync) {
  checkSignatures(db);
  db.exec(TO_V3);
}

function migrateToV5(db: DatabaseSync) {
  const count = () => Number((db.prepare("SELECT count(*) AS n FROM sessions").get() as { n: bigint }).n);
  const before = count();
  db.exec(TO_V5);
  if (count() !== before) throw new Error("checkout file: version 5 did not keep every session");
}

/**
 * Version 6: an App session keeps the look its App's server opened it with, null on older rows, which keep the window
 * they were opened in; the trigger that fixes a session's terms covers it. A look's images are kept once each, by hash.
 */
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

const V1 = `
CREATE TABLE sessions (
 id TEXT PRIMARY KEY, network TEXT NOT NULL, app TEXT NOT NULL, reference TEXT, return_url TEXT NOT NULL,
 packs TEXT NOT NULL, always_sell INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 purchase_id TEXT, ended TEXT CHECK (ended IN ('sold','kept','abandoned')), ended_at INTEGER,
 sale_signature TEXT UNIQUE, sale_amount INTEGER, pending_sale TEXT, continued_in TEXT, claimed_at INTEGER
);
CREATE UNIQUE INDEX one_session_per_purchase ON sessions (purchase_id) WHERE purchase_id IS NOT NULL;
CREATE INDEX sessions_by_app ON sessions (app, created_at);
`;
const V5 = SESSIONS_TABLE("sessions", V5_FEE) + V3_REST + TO_V4 + V5_PURCHASES;

const V6 = V5 + TO_V6;

/**
 * Version 8 adds two tables and changes none: what Kasor has paid each partner, one row for each wallet a payout
 * transaction paid, and the pages, owners and tokens the operator has switched off.
 */
const TO_V8 = `
CREATE TABLE payouts (
  network TEXT NOT NULL,
  signature TEXT NOT NULL,
  payee TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  slot INTEGER NOT NULL,
  recorded_at INTEGER NOT NULL,
  PRIMARY KEY (network, signature, payee)
);
CREATE INDEX payouts_by_payee ON payouts (network, payee);
CREATE TABLE blocked (
  network TEXT NOT NULL,
  target TEXT NOT NULL,
  blocked_at INTEGER NOT NULL,
  PRIMARY KEY (network, target)
);
`;

const V8 = V6 + TO_V8;

/** Whether `column` holds a game's pull, a room's (`room:…`) or a Pack Split's (`split:…`), and not a Purchase's id. */
const gamePull = (column: string) =>
  `((${column} > 'room:' AND ${column} < 'room;') OR (${column} > 'split:' AND ${column} < 'split;'))`;

export function validateCheckout(db: DatabaseSync, version: number) {
  if (version === 3 || version === 4) {
    // The releases that created v3 and v4 put the fee condition in the public-session CHECK.
    const rest = V3_REST + (version === 4 ? TO_V4 : "");
    const released = SESSIONS_TABLE("sessions", "", "AND pack_fee_bps IS NULL ");
    if (matchesSchema(db, released + rest, SESSIONS_TABLE("sessions", V3_FEE) + rest)) return;
  } else if (version === 8) {
    if (matchesSchema(db, V8)) return;
  } else if (version === 6 || version === 7) {
    if (matchesSchema(db, V6)) return;
    if (version === 6 && applicationId(db) && matchesSchema(db, V5))
      throw new Error(
        "The checkout file is the developer branch's stamped version 6 with version 5 tables. This build cannot migrate it.",
      );
  } else if (matchesSchema(db, version === 1 ? V1 : version === 2 ? V1 + TO_V2 : V5)) {
    // Check before enabling WAL as well as inside the migration transaction.
    if (version === 2) checkSignatures(db);
    return;
  }
  const detail =
    version === 3 &&
    !db.prepare("SELECT 1 FROM pragma_table_xinfo('sessions') WHERE name='usdc_kept_at'").get()
      ? ": missing usdc_kept_at"
      : "";
  throw new Error(`The checkout file has an unknown schema at version ${version}${detail}`);
}

export type CheckoutStore = ReturnType<typeof openCheckoutStore>;

const rehearsalMint = (s: StoredSession, forToken: boolean | undefined) =>
  forToken && rehearses(s.network) ? s.depositToken : null;

/** A swap may be issued or sent only on a sold session with no swap recorded, none in flight and none held as unverified. */
const SWAP_OPEN =
  "ended = 'sold' AND swap_signature IS NULL AND pending_swap IS NULL AND swap_unverified IS NULL";

/**
 * A sale with its swap in one transaction may be issued or sent only while the Card can still be sold through the
 * session and nothing of it is in flight: no reported sale, no swap sent, none held as unverified.
 */
const SALE_SWAP_OPEN = `(${SELLABLE}) AND pending_sale IS NULL AND swap_signature IS NULL AND pending_swap IS NULL`;

export function openCheckoutStore(options: { file: string; network: Network }) {
  const { network } = options;
  const { db, tx, prepare } = openRecordFile({
    ...options,
    name: "checkout",
    readBigInts: true,
    pragmas: "PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;",
    validate: validateCheckout,
    migrations: [
      (db, network) => {
        db.exec(V8);
        stamp(db, network);
      },
      (db) => db.exec(TO_V2),
      migrateToV3,
      (db) => db.exec(TO_V4),
      migrateToV5,
      (db) => db.exec(TO_V6),
      stamp,
      (db) => db.exec(TO_V8),
    ],
    otherNetwork: networkGuard("checkout", "sessions", 7),
  });

  const get = (id: string) => {
    const row = prepare("SELECT * FROM sessions WHERE id = ? AND network = ?").get(id, network) as
      | Row
      | undefined;
    return row ? toSession(row) : undefined;
  };
  const list = (sql: string, ...values: SQLInputValue[]) =>
    (prepare(sql).all(...values) as Row[]).map(toSession);
  // An absent binding is different from a known App or USDC purchase.
  function purchaseBinding(id: string): StoredSession | undefined {
    return list(
      `SELECT s.* FROM session_purchases p JOIN sessions s ON p.session=s.id
      WHERE p.purchase_id=? AND s.network=?`,
      id,
      network,
    )[0];
  }
  /** Every Purchase bound to the sessions `where` picks, with the Pack Fee and owner it was bound under. */
  const bindings = (where: string, ...values: SQLInputValue[]) =>
    prepare(
      `SELECT s.*, p.purchase_id AS bound_purchase, p.bound_at AS bound_at, p.pack_fee_bps AS bound_bps,
       p.fee_owner AS bound_owner FROM sessions s JOIN session_purchases p ON s.id = p.session
       WHERE s.network = ? AND ${where}`,
    )
      .all(network, ...values)
      .map((row) => ({
        session: toSession(row as Row),
        purchaseId: String(row.bound_purchase),
        boundAt: Number(row.bound_at),
        packFeeBps: row.bound_bps === null ? null : Number(row.bound_bps),
        owner: row.bound_owner === null ? null : String(row.bound_owner),
      }));
  const bound = (where: string, ...values: SQLInputValue[]): BoundPurchase[] =>
    bindings(where, ...values).map(({ session, purchaseId, boundAt, packFeeBps, owner }) => ({
      session: session as PublicSession,
      purchase: purchaseId,
      boundAt,
      fee: owner === null ? null : { packFeeBps: Number(packFeeBps), owner },
    }));
  /**
   * One change, kept only if the session still has the revision it was read at and meets `when`: two requests that read
   * the same revision cannot both write. A write that breaks a uniqueness rule changes nothing and answers false.
   */
  const change = (s: StoredSession, set: string, values: SQLInputValue[], when = "1"): boolean => {
    try {
      const result = prepare(
        `UPDATE sessions SET ${set}, revision = revision + 1 WHERE id = ? AND network = ? AND revision = ? AND (${when})`,
      ).run(...values, s.id, network, s.revision);
      return Number(result.changes) === 1;
    } catch (error) {
      if (String(error).includes("UNIQUE")) return false;
      throw error;
    }
  };

  return {
    network,
    get,
    rotateSecret(s: PublicSession, digest: string, now: number) {
      return change(s, "secret_hash = ?,updated_at = ?", [digest, now], "kind = 'public'");
    },
    /**
     * A purchase can only be bound once. Exclude App deposits, checkouts without a destination mint and a game's
     * pulls, which the Leaderboard counts.
     */
    tokenReservations(start: number, end: number) {
      return prepare(`SELECT s.deposit_token AS mint, p.purchase_id AS purchase
        FROM session_purchases p JOIN sessions s ON p.session=s.id
        WHERE s.network=? AND s.kind='public' AND s.deposit_token IS NOT NULL
          AND NOT ${gamePull("p.purchase_id")} AND p.bound_at>=? AND p.bound_at<?`).all(
        network,
        start,
        end,
      ) as {
        mint: string;
        purchase: string;
      }[];
    },
    pagePurchases(page: string, start: number): BoundPurchase[] {
      return bound("s.kind='public' AND s.page_id=? AND p.bound_at>=?", page, start);
    },
    /** Every purchase reserved since `start` for a token, from no token page: its session's `depositToken` names it. */
    unpagedTokenPurchases(start: number): BoundPurchase[] {
      return bound(
        "s.kind='public' AND s.page_id IS NULL AND s.deposit_token IS NOT NULL AND p.bound_at>=?",
        start,
      );
    },
    /** Every purchase reserved with a share for a page's owner, newest first; of one owner when named. */
    ownerFees(owner?: string): BoundPurchase[] {
      return bound(
        `p.fee_owner IS NOT NULL ${owner ? "AND p.fee_owner = ?" : ""} ORDER BY p.bound_at DESC, p.rowid DESC`,
        ...(owner ? [owner] : []),
      );
    },
    open(
      s: Pick<AppSession, "id" | "app" | "reference" | "returnUrl" | "packs" | "depositToken"> & {
        look?: StoredLook | null;
      },
      now: number,
      images: { hash: string; data: string }[] = [],
    ): AppSession {
      return tx(() => {
        const keep = db.prepare(
          "INSERT OR IGNORE INTO look_images (hash, data, created_at) VALUES (?, ?, ?)",
        );
        for (const image of images) keep.run(image.hash, image.data, now);
        db.prepare(
          `INSERT INTO sessions (id, network, kind, source, app, reference, return_url, packs, always_sell, deposit_token,
         look, created_at, updated_at) VALUES (?, ?, 'app', 'app', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          s.id,
          network,
          s.app,
          s.reference,
          s.returnUrl,
          JSON.stringify(s.packs),
          0,
          s.depositToken,
          !s.look ? null : JSON.stringify(s.look),
          now,
          now,
        );
        return get(s.id) as AppSession;
      });
    },
    /** An image a look keeps, as the data URL it was given in. */
    lookImage(hash: string): string | undefined {
      const row = db.prepare("SELECT data FROM look_images WHERE hash = ?").get(hash);
      return row ? String(row.data) : undefined;
    },
    openPublic(
      s: {
        id: string;
        wallet: string;
        /** The token to swap the sale into; null for USDC. */
        destination: string | null;
        source: PublicSource;
        packs: string[];
        page?: { id: string; revision: number };
        secretHash: string;
      },
      now: number,
    ): PublicSession {
      return tx(() => {
        db.prepare(
          `INSERT INTO sessions (id, network, kind, source, wallet, page_id, page_revision, packs, always_sell,
         deposit_token, secret_hash, created_at, updated_at) VALUES (?, ?, 'public', ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
        ).run(
          s.id,
          network,
          s.source,
          s.wallet,
          s.page?.id ?? null,
          s.page?.revision ?? null,
          JSON.stringify(s.packs),
          s.destination,
          s.secretHash,
          now,
          now,
        );
        return get(s.id) as PublicSession;
      });
    },
    /** A checkout for a Card its Player already has and keeps, with the pull that gave it: open only to a sale. */
    openKept(
      s: {
        id: string;
        wallet: string;
        destination: string | null;
        packs: string[];
        purchaseId: string;
        secretHash: string;
      },
      at: number,
    ) {
      tx(() => {
        db.prepare(
          `INSERT INTO sessions (id, network, kind, source, wallet, packs, always_sell, deposit_token, secret_hash,
           created_at, updated_at) VALUES (?, ?, 'public', 'direct', ?, ?, 0, ?, ?, ?, ?)`,
        ).run(s.id, network, s.wallet, JSON.stringify(s.packs), s.destination, s.secretHash, at, at);
        // An update, because that is what writes the pull into `session_purchases`.
        db.prepare("UPDATE sessions SET purchase_id = ?, ended = 'kept', ended_at = ? WHERE id = ?").run(
          s.purchaseId,
          at,
          s.id,
        );
      });
    },
    /** The newest checkout of a game's pull of this Card: such a pull's id ends with its Card. */
    newestGamePull(card: string): StoredSession | undefined {
      return list(
        `SELECT * FROM sessions WHERE network = ? AND ${gamePull("purchase_id")}
         AND purchase_id GLOB '*:' || ? ORDER BY created_at DESC, rowid DESC LIMIT 1`,
        network,
        card,
      )[0];
    },
    /** Whether a transaction is already some session's sale or swap. */
    signatureUsed(signature: string): boolean {
      return db.prepare("SELECT 1 FROM chain_signatures WHERE signature = ?").get(signature) !== undefined;
    },
    /**
     * Every Purchase an App session was bound to, of one app or of every app, newest session first and its newest
     * Purchase first: the fee record is read from them. A replaced Purchase paid late after all is the App's rip too.
     */
    appPurchases(app?: string): AppPurchase[] {
      return bindings(
        `s.kind = 'app' ${app ? "AND s.app = ?" : ""}
         ORDER BY s.created_at DESC, s.rowid DESC, p.bound_at DESC, p.rowid DESC`,
        ...(app ? [app] : []),
      ).map(({ session, purchaseId, packFeeBps }) => {
        const s = session as AppSession;
        // A binding copied in before each kept its own rate has the session's, which is the held Pack's alone.
        return {
          session: s,
          purchaseId,
          packFeeBps: packFeeBps ?? (s.purchaseId === purchaseId ? s.packFeeBps : null),
        };
      });
    },
    /** The app's sessions holding a purchase and not ended, newest first: the ones a returning Player may continue. */
    unfinished(app: string, since: number): AppSession[] {
      return list(
        `SELECT * FROM sessions WHERE kind = 'app' AND app = ? AND network = ? AND purchase_id IS NOT NULL
         AND ended IS NULL AND created_at >= ? ORDER BY created_at DESC LIMIT 50`,
        app,
        network,
        since,
      ) as AppSession[];
    },
    /** A wallet's public sessions that hold a purchase and were not kept, newest first: where a Player finds her journey again. */
    publicOf(wallet: string): PublicSession[] {
      return list(
        `SELECT * FROM sessions WHERE kind = 'public' AND wallet = ? AND network = ? AND purchase_id IS NOT NULL
         AND (ended IS NULL OR ended = 'sold') ORDER BY created_at DESC LIMIT 50`,
        wallet,
        network,
      ) as PublicSession[];
    },
    /** A wallet's public sessions that hold a purchase, however they ended, newest first: where its Cards came from. */
    purchasedOf(wallet: string): PublicSession[] {
      return list(
        `SELECT * FROM sessions WHERE kind = 'public' AND wallet = ? AND network = ? AND purchase_id IS NOT NULL
         ORDER BY created_at DESC LIMIT 200`,
        wallet,
        network,
      ) as PublicSession[];
    },
    /** Binds the purchase the pack route reserved, only if the session still holds the purchase it was read with. */
    bind(
      s: StoredSession,
      purchaseId: string,
      fee: { packFeeBps: number; owner?: string } | null,
      now: number,
    ): boolean {
      return change(
        s,
        "purchase_id = ?, pack_fee_bps = ?, fee_owner = ?, updated_at = ?",
        [purchaseId, fee?.packFeeBps ?? null, fee?.owner ?? null, now],
        "ended IS NULL",
      );
    },
    resolveRehearsal(s: StoredSession, result: RehearsedSwap | undefined, now: number) {
      return change(
        s,
        "swap_mint = ?, swap_amount = ?, swap_decimals = ?, updated_at = ?",
        [result?.mint ?? null, result?.amount ?? null, result?.decimals ?? null, now],
        "ended = 'sold' AND swap_signature IS NULL AND swap_mint IS NOT NULL AND swap_amount IS NULL",
      );
    },
    end(
      s: StoredSession,
      ending: Ending,
      now: number,
      sale?: { signature: string; amount: bigint; slot: bigint | null; forToken?: boolean },
    ): boolean {
      return change(
        s,
        "ended = ?, ended_at = ?, sale_signature = ?, sale_amount = ?, sale_slot = ?, pending_sale = NULL, " +
          "pending_sale_valid_until = NULL, swap_mint = ?, swap_amount = NULL, swap_decimals = NULL, swap_issued = NULL, " +
          "updated_at = ?",
        [
          ending,
          now,
          sale?.signature ?? null,
          sale?.amount ?? null,
          sale?.slot ?? null,
          rehearsalMint(s, sale?.forToken),
          now,
        ],
        // An issued sale-with-swap dies with the choice it was issued under; one already sent holds every ending off.
        `(${ending === "sold" ? SELLABLE : "ended IS NULL AND swap_unverified IS NULL"}) AND pending_swap IS NULL`,
      );
    },
    purchaseBinding,
    /** The token checkout a Purchase was paid through, whatever became of it. */
    publicOfPurchase(id: string): PublicSession | undefined {
      const session = purchaseBinding(id);
      return session?.kind === "public" ? session : undefined;
    },
    /** Every Purchase a session has held, oldest first: a replaced one that was paid after all still belongs to it. */
    purchasesOf(session: string): string[] {
      return (
        db
          .prepare("SELECT purchase_id FROM session_purchases WHERE session = ? ORDER BY bound_at, rowid")
          .all(session) as { purchase_id: string }[]
      ).map((r) => r.purchase_id);
    },
    /** Without a swap signature the mint alone records pending intent, and an amount records a rehearsal. */
    saleReported(
      s: StoredSession,
      attempt: Pending,
      now: number,
      forToken = s.pendingSale?.forToken,
    ): boolean {
      return change(
        s,
        "pending_sale = ?, pending_sale_valid_until = ?, swap_mint = ?, updated_at = ?",
        [attempt.signature, attempt.validUntil, forToken ? s.depositToken : null, now],
        SELLABLE,
      );
    },
    /** Records that the Player keeps a sold checkout's USDC, while no swap of it was recorded. */
    usdcKept(s: StoredSession, now: number): boolean {
      return change(
        s,
        "usdc_kept_at = ?, updated_at = ?",
        [now, now],
        "kind = 'public' AND ended = 'sold' AND swap_signature IS NULL AND usdc_kept_at IS NULL",
      );
    },
    saleNotLanded(s: StoredSession, now: number): boolean {
      return change(
        s,
        "pending_sale = NULL, pending_sale_valid_until = NULL, swap_mint = NULL, updated_at = ?",
        [now],
      );
    },
    discardIssue(s: StoredSession) {
      return change(
        s,
        "swap_issued = NULL",
        [],
        "swap_issued IS NOT NULL AND pending_swap IS NULL AND swap_unverified IS NULL",
      );
    },
    /** Keeps the swap the server just asked Jupiter for; replaces an earlier one nobody signed. */
    issueSwap(s: StoredSession, issued: IssuedSwap, now: number): boolean {
      return change(s, "swap_issued = ?, updated_at = ?", [issuedJson(issued), now], SWAP_OPEN);
    },
    /** Keeps the wallet's signed swap before it is sent: from now on it is read until the chain decides it. */
    swapSent(
      s: StoredSession,
      attempt: Pending & { bytes: string; validUntil: bigint },
      now: number,
    ): boolean {
      return change(
        s,
        "pending_swap = ?, pending_swap_valid_until = ?, pending_swap_bytes = ?, updated_at = ?",
        [attempt.signature, attempt.validUntil, attempt.bytes, now],
        `${SWAP_OPEN} AND swap_issued IS NOT NULL`,
      );
    },
    /** Keeps the sale-with-swap the server just built; replaces an earlier one nobody signed. */
    issueSaleSwap(s: StoredSession, issued: IssuedSwap & { sale: { quoteExpiresAt: number } }, now: number) {
      return change(s, "swap_issued = ?, updated_at = ?", [issuedJson(issued), now], SALE_SWAP_OPEN);
    },
    /** Keeps the wallet's signed sale-with-swap before it is sent. */
    saleSwapSent(
      s: StoredSession,
      attempt: Pending & { bytes: string; validUntil: bigint },
      now: number,
    ): boolean {
      return change(
        s,
        "pending_swap = ?, pending_swap_valid_until = ?, pending_swap_bytes = ?, updated_at = ?",
        [attempt.signature, attempt.validUntil, attempt.bytes, now],
        `${SALE_SWAP_OPEN} AND json_extract(swap_issued, '$.sale') IS NOT NULL`,
      );
    },
    /** The sale-with-swap is finalized and proven: the session ends sold and swapped by the one signature. */
    soldAndSwapped(
      s: StoredSession,
      sale: { signature: string; amount: bigint; slot: bigint | null },
      swap: Swap | null,
      now: number,
    ): boolean {
      return change(
        s,
        "ended = 'sold', ended_at = ?, sale_signature = ?, sale_amount = ?, sale_slot = ?, swap_signature = ?, " +
          "swap_mint = ?, swap_amount = ?, swap_decimals = ?, swap_issued = NULL, pending_swap = NULL, " +
          "pending_swap_valid_until = NULL, pending_swap_bytes = NULL, updated_at = ?",
        [
          now,
          sale.signature,
          sale.amount,
          sale.slot,
          swap?.signature ?? null,
          swap?.mint ?? rehearsalMint(s, s.kind === "app"),
          swap?.amount.toString() ?? null,
          swap?.decimals ?? null,
          now,
        ],
        `(${SELLABLE}) AND swap_signature IS NULL AND pending_swap IS NOT NULL AND json_extract(swap_issued, '$.sale') IS NOT NULL`,
      );
    },
    /** Forgets a pending swap the chain refused or let expire, and the swap it was issued as: a fresh quote comes next. */
    swapNotLanded(s: StoredSession, now: number): boolean {
      return change(
        s,
        "pending_swap = NULL, pending_swap_valid_until = NULL, pending_swap_bytes = NULL, swap_issued = NULL, updated_at = ?",
        [now],
        "pending_swap IS NOT NULL",
      );
    },
    /** A swap that landed but failed its proof: kept, and the session offers no new swap. */
    swapUnverified(s: StoredSession, unverified: UnverifiedSwap, now: number): boolean {
      return change(
        s,
        "swap_unverified = ?, pending_swap = NULL, pending_swap_valid_until = NULL, pending_swap_bytes = NULL, updated_at = ?",
        [JSON.stringify(unverified), now],
        "swap_signature IS NULL",
      );
    },
    swapped(s: StoredSession, swap: Swap, now: number): boolean {
      return change(
        s,
        "swap_signature = ?, swap_mint = ?, swap_amount = ?, swap_decimals = ?, swap_issued = NULL, pending_swap = NULL, " +
          "pending_swap_valid_until = NULL, pending_swap_bytes = NULL, updated_at = ?",
        [swap.signature, swap.mint, swap.amount.toString(), swap.decimals, now],
        "ended = 'sold' AND swap_signature IS NULL",
      );
    },
    /** A newer session that handed its Player back to an older unfinished one ends there, naming it. */
    continuedIn(s: AppSession, into: string, now: number): boolean {
      return change(
        s,
        "ended = 'abandoned', ended_at = ?, continued_in = ?, updated_at = ?",
        [now, into, now],
        "ended IS NULL AND kind = 'app'",
      );
    },
    claim(s: AppSession, now: number): boolean {
      return change(s, "claimed_at = ?, updated_at = ?", [now, now], "claimed_at IS NULL AND kind = 'app'");
    },
    /** Every purchase a session reserved, with the session it was reserved in. */
    reserved(): { session: StoredSession; purchase: string }[] {
      return bindings("1 ORDER BY p.bound_at, p.rowid").map(({ session, purchaseId }) => ({
        session,
        purchase: purchaseId,
      }));
    },
    /**
     * Records what one payout transaction paid each wallet, all of it or none. A transaction already recorded changes
     * nothing: it pays once however often it is reported.
     */
    recordPayout(signature: string, paid: { payee: string; amount: bigint }[], slot: bigint, now: number) {
      tx(() => {
        const add = db.prepare(
          `INSERT OR IGNORE INTO payouts (network, signature, payee, amount, slot, recorded_at) VALUES (?, ?, ?, ?, ?, ?)`,
        );
        for (const { payee, amount } of paid) add.run(network, signature, payee, amount, slot, now);
      });
    },
    /** Every payout recorded, newest first; one wallet's when named. */
    payouts(payee?: string): Payout[] {
      return db
        .prepare(
          `SELECT * FROM payouts WHERE network = ? ${payee ? "AND payee = ?" : ""} ORDER BY recorded_at DESC, rowid DESC`,
        )
        .all(network, ...(payee ? [payee] : []))
        .map((r) => ({
          signature: String(r.signature),
          payee: String(r.payee),
          amount: BigInt(r.amount as bigint),
          slot: BigInt(r.slot as bigint),
          recordedAt: Number(r.recorded_at),
        }));
    },
    paidTo(payee: string): bigint {
      const row = db
        .prepare("SELECT coalesce(sum(amount), 0) AS paid FROM payouts WHERE network = ? AND payee = ?")
        .get(network, payee) as { paid: bigint };
      return BigInt(row.paid);
    },
    /** Switches a page, an owner's wallet or a token's mint off, or back on. */
    setBlocked(target: string, blocked: boolean, now: number) {
      if (blocked)
        db.prepare("INSERT OR IGNORE INTO blocked (network, target, blocked_at) VALUES (?, ?, ?)").run(
          network,
          target,
          now,
        );
      else db.prepare("DELETE FROM blocked WHERE network = ? AND target = ?").run(network, target);
    },
    blocked(): string[] {
      return db
        .prepare("SELECT target FROM blocked WHERE network = ? ORDER BY blocked_at, rowid")
        .all(network)
        .map((r) => String(r.target));
    },
    close() {
      db.close();
    },
  };
}
