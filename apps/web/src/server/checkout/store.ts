import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { Network } from "@/lib/config";

const SCHEMA_VERSION = 1;

export type Ending = "sold" | "kept" | "abandoned";

/** One checkout session as stored. What the purchase did is not copied here: it is read from the purchase record. */
export type StoredSession = {
  id: string;
  network: Network;
  app: string;
  reference: string | null;
  returnUrl: string;
  packs: string[];
  alwaysSell: boolean;
  createdAt: number;
  updatedAt: number;
  purchaseId: string | null;
  ended: Ending | null;
  endedAt: number | null;
  saleSignature: string | null;
  saleAmount: bigint | null;
  /** A sale the window signed and reported before the chain had it; any later read checks it again. */
  pendingSale: string | null;
  continuedIn: string | null;
  openedBy: "app" | "window";
  claimedAt: number | null;
};

const SCHEMA = `
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  network TEXT NOT NULL,
  app TEXT NOT NULL,
  reference TEXT,
  return_url TEXT NOT NULL,
  packs TEXT NOT NULL,
  always_sell INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  purchase_id TEXT,
  ended TEXT CHECK (ended IN ('sold','kept','abandoned')),
  ended_at INTEGER,
  sale_signature TEXT UNIQUE,
  sale_amount INTEGER,
  pending_sale TEXT,
  continued_in TEXT,
  opened_by TEXT NOT NULL CHECK (opened_by IN ('app','window')),
  claimed_at INTEGER
);
CREATE UNIQUE INDEX one_session_per_purchase ON sessions (purchase_id) WHERE purchase_id IS NOT NULL;
CREATE INDEX sessions_by_app ON sessions (app, created_at);
`;

type Row = Record<string, SQLInputValue>;
const num = (v: SQLInputValue) => (v === null || v === undefined ? null : Number(v));
const str = (v: SQLInputValue) => (v === null || v === undefined ? null : String(v));

function toSession(r: Row): StoredSession {
  return {
    id: String(r.id),
    network: r.network as Network,
    app: String(r.app),
    reference: str(r.reference),
    returnUrl: String(r.return_url),
    packs: JSON.parse(String(r.packs)) as string[],
    alwaysSell: Number(r.always_sell) === 1,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    purchaseId: str(r.purchase_id),
    ended: str(r.ended) as Ending | null,
    endedAt: num(r.ended_at),
    saleSignature: str(r.sale_signature),
    saleAmount:
      r.sale_amount === null || r.sale_amount === undefined ? null : BigInt(r.sale_amount as bigint),
    pendingSale: str(r.pending_sale),
    continuedIn: str(r.continued_in),
    openedBy: String(r.opened_by) as "app" | "window",
    claimedAt: num(r.claimed_at),
  };
}

export type CheckoutStore = ReturnType<typeof openCheckoutStore>;

export function openCheckoutStore(options: { file: string; network: Network }) {
  const { network } = options;
  const db = new DatabaseSync(options.file, { readBigInts: true });
  db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
  const version = Number((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
  if (version === 0) db.exec(`BEGIN; ${SCHEMA} PRAGMA user_version = ${SCHEMA_VERSION}; COMMIT;`);
  else if (version !== SCHEMA_VERSION)
    throw new Error(`checkout file has schema ${version}, not ${SCHEMA_VERSION}`);

  const get = (id: string) => {
    const row = db.prepare("SELECT * FROM sessions WHERE id = ? AND network = ?").get(id, network) as
      | Row
      | undefined;
    return row ? toSession(row) : undefined;
  };
  /** One change, kept only if the session still has the `updated_at` it was read with, so two requests cannot both end it. */
  const change = (id: string, readAt: number, set: string, values: SQLInputValue[]): boolean => {
    try {
      const result = db
        .prepare(`UPDATE sessions SET ${set} WHERE id = ? AND network = ? AND updated_at = ?`)
        .run(...values, id, network, readAt);
      return Number(result.changes) === 1;
    } catch (error) {
      if (String(error).includes("UNIQUE")) return false;
      throw error;
    }
  };

  return {
    network,
    get,
    open(
      s: Pick<StoredSession, "id" | "app" | "reference" | "returnUrl" | "packs" | "alwaysSell" | "openedBy">,
      now: number,
    ) {
      db.prepare(
        `INSERT INTO sessions (id, network, app, reference, return_url, packs, always_sell, opened_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        s.id,
        network,
        s.app,
        s.reference,
        s.returnUrl,
        JSON.stringify(s.packs),
        s.alwaysSell ? 1 : 0,
        s.openedBy,
        now,
        now,
      );
      return get(s.id) as StoredSession;
    },
    bySaleSignature(signature: string): StoredSession | undefined {
      const row = db.prepare("SELECT * FROM sessions WHERE sale_signature = ?").get(signature) as
        | Row
        | undefined;
      return row ? toSession(row) : undefined;
    },
    /** The app's sessions holding a purchase and not ended, newest first: the ones a returning Player may continue. */
    unfinished(app: string, since: number): StoredSession[] {
      return (
        db
          .prepare(
            `SELECT * FROM sessions WHERE app = ? AND network = ? AND purchase_id IS NOT NULL AND ended IS NULL
             AND created_at >= ? ORDER BY created_at DESC LIMIT 50`,
          )
          .all(app, network, since) as Row[]
      ).map(toSession);
    },
    bind(s: StoredSession, purchaseId: string, now: number): boolean {
      return change(s.id, s.updatedAt, "purchase_id = ?, updated_at = ?", [purchaseId, now]);
    },
    end(
      s: StoredSession,
      ending: Ending,
      now: number,
      sale?: { signature: string; amount: bigint },
    ): boolean {
      return change(
        s.id,
        s.updatedAt,
        "ended = ?, ended_at = ?, sale_signature = ?, sale_amount = ?, pending_sale = NULL, updated_at = ?",
        [ending, now, sale?.signature ?? null, sale?.amount ?? null, now],
      );
    },
    saleReported(s: StoredSession, signature: string, now: number): boolean {
      return change(s.id, s.updatedAt, "pending_sale = ?, updated_at = ?", [signature, now]);
    },
    /** A newer session that handed its Player back to an older unfinished one ends there, naming it. */
    continuedIn(s: StoredSession, into: string, now: number): boolean {
      return change(
        s.id,
        s.updatedAt,
        "ended = 'abandoned', ended_at = ?, continued_in = ?, updated_at = ?",
        [now, into, now],
      );
    },
    claim(s: StoredSession, now: number): boolean {
      return change(s.id, s.updatedAt, "claimed_at = ?, updated_at = ?", [now, now]);
    },
    close() {
      db.close();
    },
  };
}
