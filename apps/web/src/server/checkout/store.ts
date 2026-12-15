import { existsSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { RehearsedSwap } from "@/lib/checkout/session";
import { rehearsedSwap, rehearses } from "@/lib/checkout/swapMode";
import type { Network } from "@/lib/config";

const SCHEMA_VERSION = 4;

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

/** A swap the server asked Jupiter for and handed to the window: the only message the wallet's signature is taken for. */
export type IssuedSwap = {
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
  sale?: { quoteExpiresAt: number };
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

/** One App's checkout: the App opened it with its key, and only that key reads its receipt. */
export type AppSession = SessionBase & {
  kind: "app";
  app: string;
  reference: string | null;
  returnUrl: string;
  alwaysSell: boolean;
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
const V3_TABLE = (name: string) => `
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
  CHECK ((kind = 'app') = (secret_hash IS NULL)),
  CHECK ((kind = 'app') = (app IS NOT NULL AND return_url IS NOT NULL AND source = 'app' AND wallet IS NULL)),
  CHECK (kind = 'app' OR (app IS NULL AND return_url IS NULL AND reference IS NULL AND claimed_at IS NULL
    AND continued_in IS NULL AND pack_fee_bps IS NULL AND wallet IS NOT NULL AND source <> 'app')),
  CHECK ((page_id IS NULL) = (page_revision IS NULL)),
  CHECK ((source IN ('page','button')) = (page_id IS NOT NULL))
);
`;

const V3_REST = `
CREATE UNIQUE INDEX one_session_per_purchase ON sessions (purchase_id) WHERE purchase_id IS NOT NULL;
CREATE UNIQUE INDEX one_session_per_swap ON sessions (swap_signature) WHERE swap_signature IS NOT NULL;
CREATE INDEX sessions_by_app ON sessions (app, created_at) WHERE kind = 'app';
CREATE INDEX sessions_by_wallet ON sessions (wallet, created_at) WHERE kind = 'public';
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
BEGIN INSERT INTO chain_signatures (signature, session, role) VALUES (NEW.swap_signature, NEW.id, 'swap'); END;
`;

/**
 * Version 4: one transaction may be both a session's sale and its swap (a sale built with its swap behind it). The
 * sale's row of `chain_signatures` already keeps every other session from using it, so the swap adds none.
 */
const TO_V4 = `
DROP TRIGGER swap_signature_once;
CREATE TRIGGER swap_signature_once AFTER UPDATE OF swap_signature ON sessions
WHEN NEW.swap_signature IS NOT NULL AND NEW.swap_signature IS NOT OLD.swap_signature
  AND NEW.swap_signature IS NOT NEW.sale_signature
BEGIN INSERT INTO chain_signatures (signature, session, role) VALUES (NEW.swap_signature, NEW.id, 'swap'); END;
`;

const V2_COLUMNS =
  "id, network, app, reference, return_url, packs, always_sell, created_at, updated_at, purchase_id, ended, ended_at, " +
  "sale_signature, sale_amount, pending_sale, continued_in, claimed_at, deposit_token, pack_fee_bps, swap_signature, " +
  "swap_mint, swap_amount, swap_decimals";

const TO_V3 = `
${V3_TABLE("sessions_v3")}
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

type Row = Record<string, SQLInputValue>;
const num = (v: SQLInputValue) => (v === null || v === undefined ? null : Number(v));
const str = (v: SQLInputValue) => (v === null || v === undefined ? null : String(v));
const big = (v: SQLInputValue) => (v === null || v === undefined ? null : BigInt(v as bigint));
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
  messageHash: String(raw.messageHash),
  validUntil: BigInt(String(raw.validUntil)),
  inAmount: BigInt(String(raw.inAmount)),
  minOut: BigInt(String(raw.minOut)),
  issuedAt: Number(raw.issuedAt),
  ...(raw.sale
    ? { sale: { quoteExpiresAt: Number((raw.sale as { quoteExpiresAt: unknown }).quoteExpiresAt) } }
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
    alwaysSell: Number(r.always_sell) === 1,
    packFeeBps: num(r.pack_fee_bps),
    continuedIn: str(r.continued_in),
    claimedAt: num(r.claimed_at),
  };
}

/** Moves a version-2 file to version 3 in one transaction, after a copy to roll back to; refuses a signature used twice. */
function migrateToV3(db: DatabaseSync, file: string): void {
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
  const backup = `${file}.v2.bak`;
  if (!existsSync(backup)) db.prepare("VACUUM INTO ?").run(backup);
  db.exec(`PRAGMA foreign_keys = OFF; BEGIN; ${TO_V3} PRAGMA user_version = 3; COMMIT;`);
}

/**
 * Moves a version-3 file to version 4 in one transaction, after a copy. The copy is a way back only until the first
 * write: after it, a signed sale it lacks may still land, so a fault is fixed forward (ADR 0016).
 */
function migrateToV4(db: DatabaseSync, file: string): void {
  const backup = `${file}.v3.bak`;
  if (!existsSync(backup)) db.prepare("VACUUM INTO ?").run(backup);
  db.exec(`BEGIN; ${TO_V4} PRAGMA user_version = ${SCHEMA_VERSION}; COMMIT;`);
}

export type CheckoutStore = ReturnType<typeof openCheckoutStore>;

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
  const db = new DatabaseSync(options.file, { readBigInts: true });
  db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
  const version = Number((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
  try {
    if (version === 0)
      db.exec(
        `BEGIN; ${V3_TABLE("sessions")} ${V3_REST} ${TO_V4} PRAGMA user_version = ${SCHEMA_VERSION}; COMMIT;`,
      );
    else if (version > SCHEMA_VERSION)
      throw new Error(`checkout file has schema ${version}, not ${SCHEMA_VERSION}`);
    else {
      if (version === 1) db.exec(`BEGIN; ${TO_V2} PRAGMA user_version = 2; COMMIT;`);
      if (version <= 2) migrateToV3(db, options.file);
      if (version <= 3) migrateToV4(db, options.file);
    }
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    db.close();
    throw error;
  }

  const get = (id: string) => {
    const row = db.prepare("SELECT * FROM sessions WHERE id = ? AND network = ?").get(id, network) as
      | Row
      | undefined;
    return row ? toSession(row) : undefined;
  };
  const list = (sql: string, ...values: SQLInputValue[]) =>
    (db.prepare(sql).all(...values) as Row[]).map(toSession);
  /**
   * One change, kept only if the session still has the revision it was read at and meets `when`: two requests that read
   * the same revision cannot both write. A write that breaks a uniqueness rule changes nothing and answers false.
   */
  const change = (s: StoredSession, set: string, values: SQLInputValue[], when = "1"): boolean => {
    try {
      const result = db
        .prepare(
          `UPDATE sessions SET ${set}, revision = revision + 1 WHERE id = ? AND network = ? AND revision = ? AND (${when})`,
        )
        .run(...values, s.id, network, s.revision);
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
    /** A purchase can only be bound once. Exclude App deposits and checkouts without a destination mint. */
    tokenReservations(start: number, end: number) {
      return db
        .prepare(`SELECT s.deposit_token AS mint, p.purchase_id AS purchase
        FROM session_purchases p JOIN sessions s ON p.session=s.id
        WHERE s.network=? AND s.kind='public' AND s.deposit_token IS NOT NULL
          AND p.bound_at>=? AND p.bound_at<?`)
        .all(network, start, end) as { mint: string; purchase: string }[];
    },
    pagePurchases(page: string, start: number) {
      const rows = db
        .prepare(`SELECT s.*,p.purchase_id AS bound_purchase FROM sessions s
      JOIN session_purchases p ON s.id=p.session
      WHERE s.kind='public' AND s.network=? AND s.page_id=? AND p.bound_at>=?`)
        .all(network, page, start);
      return rows.map((row) => ({
        session: toSession(row as Row) as PublicSession,
        purchase: String(row.bound_purchase),
      }));
    },
    open(
      s: Pick<AppSession, "id" | "app" | "reference" | "returnUrl" | "packs" | "alwaysSell" | "depositToken">,
      now: number,
    ): AppSession {
      db.prepare(
        `INSERT INTO sessions (id, network, kind, source, app, reference, return_url, packs, always_sell, deposit_token,
         created_at, updated_at) VALUES (?, ?, 'app', 'app', ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        s.id,
        network,
        s.app,
        s.reference,
        s.returnUrl,
        JSON.stringify(s.packs),
        s.alwaysSell ? 1 : 0,
        s.depositToken,
        now,
        now,
      );
      return get(s.id) as AppSession;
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
    },
    /** Whether a transaction is already some session's sale or swap. */
    signatureUsed(signature: string): boolean {
      return db.prepare("SELECT 1 FROM chain_signatures WHERE signature = ?").get(signature) !== undefined;
    },
    /** App sessions holding a purchase, newest first, of one app or of every app: the fee record is read from them. */
    withPurchase(app?: string): AppSession[] {
      const sql = `SELECT * FROM sessions WHERE network = ? AND kind = 'app' AND purchase_id IS NOT NULL
        ${app ? "AND app = ?" : ""} ORDER BY created_at DESC, rowid DESC`;
      return list(sql, network, ...(app ? [app] : [])) as AppSession[];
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
    bind(s: StoredSession, purchaseId: string, packFeeBps: number | null, now: number): boolean {
      return change(
        s,
        "purchase_id = ?, pack_fee_bps = ?, updated_at = ?",
        [purchaseId, packFeeBps, now],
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
          sale?.forToken && rehearses(s.network) ? s.depositToken : null,
          now,
        ],
        // An issued sale-with-swap dies with the choice it was issued under; one already sent holds every ending off.
        `(${ending === "sold" ? SELLABLE : "ended IS NULL AND swap_unverified IS NULL"}) AND pending_swap IS NULL`,
      );
    },
    /** The token checkout a Purchase was paid through, whatever became of it: where its Card's token page is read. */
    publicOfPurchase(purchaseId: string): PublicSession | undefined {
      return list(
        `SELECT s.* FROM session_purchases p JOIN sessions s ON p.session = s.id
         WHERE p.purchase_id = ? AND s.kind = 'public' AND s.network = ?`,
        purchaseId,
        network,
      )[0] as PublicSession | undefined;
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
      sale: { amount: bigint; slot: bigint | null },
      swap: Swap,
      now: number,
    ): boolean {
      return change(
        s,
        "ended = 'sold', ended_at = ?, sale_signature = ?, sale_amount = ?, sale_slot = ?, swap_signature = ?, " +
          "swap_mint = ?, swap_amount = ?, swap_decimals = ?, swap_issued = NULL, pending_swap = NULL, " +
          "pending_swap_valid_until = NULL, pending_swap_bytes = NULL, updated_at = ?",
        [
          now,
          swap.signature,
          sale.amount,
          sale.slot,
          swap.signature,
          swap.mint,
          swap.amount.toString(),
          swap.decimals,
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
        "swap_signature = ?, swap_mint = ?, swap_amount = ?, swap_decimals = ?, pending_swap = NULL, " +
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
    close() {
      db.close();
    },
  };
}
