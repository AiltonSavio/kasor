// The referral record (ticket 43): one SQLite file per network. A row is a referral code bound to one activity when it
// started (a Purchase reserved, a Draw attested), then credited when the activity completed or dropped when it never will.
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { Network } from "@/lib/config";

const SCHEMA_VERSION = 1;

export type ReferralKind = "rip" | "borrow";
export type ReferralStatus = "pending" | "credited" | "void";

export type Referral = {
  kind: ReferralKind;
  /** A rip's Purchase id, or the hash of the attested Draw's message. */
  key: string;
  network: Network;
  code: string;
  wallet: string;
  card: string | null;
  /** A borrow's Loan account, where its Draw is looked for. */
  loan: string | null;
  /** A borrow's principal and fee as attested, in USDC base units. */
  principal: bigint | null;
  fee: bigint | null;
  boundAt: number;
  status: ReferralStatus;
  /** What was credited: a rip's paid amount, a borrow's principal. */
  amount: bigint | null;
  signature: string | null;
  /** When the activity completed: the Card's delivery, or the Draw's block time (ms). */
  convertedAt: number | null;
  voidReason: string | null;
};

const SCHEMA = `
CREATE TABLE referrals (
  kind TEXT NOT NULL CHECK (kind IN ('rip','borrow')),
  key TEXT NOT NULL,
  network TEXT NOT NULL,
  code TEXT NOT NULL,
  wallet TEXT NOT NULL,
  card TEXT,
  loan TEXT,
  principal INTEGER,
  fee INTEGER,
  bound_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','credited','void')),
  amount INTEGER,
  signature TEXT,
  converted_at INTEGER,
  void_reason TEXT,
  PRIMARY KEY (kind, key)
);
CREATE INDEX referrals_pending ON referrals (status) WHERE status = 'pending';
`;

type Row = Record<string, SQLInputValue>;
const big = (v: SQLInputValue) => (v === null || v === undefined ? null : BigInt(v as number | bigint));
const num = (v: SQLInputValue) => (v === null || v === undefined ? null : Number(v));
const str = (v: SQLInputValue) => (v === null || v === undefined ? null : String(v));

function toReferral(r: Row): Referral {
  return {
    kind: r.kind as ReferralKind,
    key: String(r.key),
    network: r.network as Network,
    code: String(r.code),
    wallet: String(r.wallet),
    card: str(r.card),
    loan: str(r.loan),
    principal: big(r.principal),
    fee: big(r.fee),
    boundAt: Number(r.bound_at),
    status: r.status as ReferralStatus,
    amount: big(r.amount),
    signature: str(r.signature),
    convertedAt: num(r.converted_at),
    voidReason: str(r.void_reason),
  };
}

export function openReferralStore(options: { file: string; network: Network }) {
  const { network } = options;
  const db = new DatabaseSync(options.file, { readBigInts: true });
  db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
  const version = Number((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
  if (version === 0) {
    db.exec(`BEGIN; ${SCHEMA} PRAGMA user_version = ${SCHEMA_VERSION}; COMMIT;`);
  } else if (version !== SCHEMA_VERSION) {
    db.close();
    throw new Error(`The referral file has schema ${version}; this build reads ${SCHEMA_VERSION}`);
  }
  const other = db.prepare("SELECT network FROM referrals WHERE network <> ? LIMIT 1").get(network);
  if (other) {
    db.close();
    throw new Error(`The referral file holds ${String(other.network)} rows; this server is ${network}`);
  }
  const all = (sql: string, ...params: SQLInputValue[]) =>
    (db.prepare(sql).all(...params) as Row[]).map(toReferral);

  return {
    network,
    close: () => db.close(),

    /** Binds a code to an activity that has started; false when it was bound already (the first code keeps it). */
    bind(input: {
      kind: ReferralKind;
      key: string;
      code: string;
      wallet: string;
      card?: string;
      loan?: string;
      principal?: bigint;
      fee?: bigint;
      at: number;
    }): boolean {
      const result = db
        .prepare(
          `INSERT OR IGNORE INTO referrals (kind, key, network, code, wallet, card, loan, principal, fee, bound_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.kind,
          input.key,
          network,
          input.code,
          input.wallet,
          input.card ?? null,
          input.loan ?? null,
          input.principal ?? null,
          input.fee ?? null,
          input.at,
        );
      return Number(result.changes) === 1;
    },

    pending: (): Referral[] => all("SELECT * FROM referrals WHERE status = 'pending' ORDER BY bound_at"),
    list: (): Referral[] => all("SELECT * FROM referrals ORDER BY bound_at, kind, key"),

    /** Marks a pending activity completed. */
    credit(
      kind: ReferralKind,
      key: string,
      done: { amount: bigint; signature?: string; convertedAt: number },
    ) {
      db.prepare(
        `UPDATE referrals SET status = 'credited', amount = ?, signature = ?, converted_at = ?
         WHERE kind = ? AND key = ? AND status = 'pending'`,
      ).run(done.amount, done.signature ?? null, done.convertedAt, kind, key);
    },

    /** Marks a pending activity as one that will never complete. */
    drop(kind: ReferralKind, key: string, reason: string) {
      db.prepare(
        "UPDATE referrals SET status = 'void', void_reason = ? WHERE kind = ? AND key = ? AND status = 'pending'",
      ).run(reason, kind, key);
    },
  };
}

export type ReferralStore = ReturnType<typeof openReferralStore>;
