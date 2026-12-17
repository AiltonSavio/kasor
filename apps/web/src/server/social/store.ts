import { createHmac } from "node:crypto";
import type { Network } from "@/lib/config";
import { PULL_WALLET_NOTICE_EFFECTIVE_AT } from "@/lib/pullNotice";
import type { PublicSession } from "../checkout/store";
import type { Purchase } from "../purchases/store";
import { openRecordFile, type Row } from "../recordFile";
import { matchesSchema, networkGuard, stamp } from "../recordStamp";
import type { AwardFacts } from "./facts";
import type { First } from "./firsts";
import { judgeReady } from "./judge";
import { publicPull } from "./read";

const schema = `
CREATE TABLE recorder (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  boundary INTEGER NOT NULL, backfill_complete INTEGER NOT NULL CHECK(backfill_complete IN (0,1)), cursor INTEGER NOT NULL, reconciled INTEGER,
  watermark INTEGER NOT NULL, sweep_end INTEGER
);
CREATE TABLE pending (
  purchase TEXT PRIMARY KEY NOT NULL, seen INTEGER NOT NULL, historical INTEGER NOT NULL DEFAULT 1, mint TEXT,
  retry INTEGER, attempts INTEGER NOT NULL DEFAULT 0, alerted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX pending_due ON pending(retry) WHERE retry IS NOT NULL;
CREATE INDEX unresolved ON pending(mint) WHERE retry IS NOT NULL AND historical=1;
CREATE TABLE pulls (
  purchase TEXT PRIMARY KEY NOT NULL, public_id TEXT NOT NULL UNIQUE,
  network TEXT NOT NULL, mint TEXT NOT NULL, page TEXT, revision INTEGER, owner TEXT,
  pack TEXT NOT NULL, address TEXT NOT NULL, name TEXT, picture TEXT,
  wallet TEXT NOT NULL, delivered INTEGER NOT NULL, insured REAL,
  backfilled INTEGER NOT NULL, deadline INTEGER, sequence INTEGER,
  grade REAL, franchise TEXT, character TEXT, facts_at INTEGER, retry INTEGER, failures INTEGER NOT NULL DEFAULT 0,
  CHECK ((deadline IS NULL) = backfilled),
  UNIQUE(network,mint,sequence)
);
CREATE TABLE judgments (
  purchase TEXT PRIMARY KEY NOT NULL REFERENCES pulls(purchase),
  network TEXT NOT NULL, mint TEXT NOT NULL, judged_at INTEGER NOT NULL,
  eligible INTEGER NOT NULL, grade REAL, franchise TEXT, character TEXT, insured REAL
);
CREATE INDEX records ON judgments(network,mint,insured) WHERE eligible=1;
CREATE TABLE firsts (
  network TEXT NOT NULL, mint TEXT NOT NULL, rule TEXT NOT NULL, subject TEXT NOT NULL,
  version INTEGER NOT NULL, starts INTEGER NOT NULL, rank INTEGER NOT NULL,
  purchase TEXT NOT NULL REFERENCES judgments(purchase),
  PRIMARY KEY(network,mint,rule,subject)
);
CREATE INDEX awards ON firsts(purchase,rank);
CREATE TABLE notices (
  event INTEGER PRIMARY KEY, purchase TEXT NOT NULL UNIQUE REFERENCES judgments(purchase)
);
CREATE INDEX feed ON pulls(mint,delivered,public_id);
CREATE INDEX unjudged ON pulls(network,mint,delivered,purchase) WHERE sequence IS NULL AND (retry IS NULL OR deadline IS NOT NULL);
CREATE INDEX waiting ON pulls(network,mint,delivered,purchase) WHERE sequence IS NULL AND backfilled=1 AND retry IS NOT NULL;
CREATE INDEX expiring ON pulls(deadline) WHERE retry>0 AND deadline IS NOT NULL;
CREATE INDEX unread ON pulls(backfilled,retry) WHERE retry IS NOT NULL;
`;

export type SocialStore = ReturnType<typeof openSocial>;
export function openSocial({
  file,
  network,
  secret,
  now,
}: {
  file: string;
  network: Network;
  secret: string;
  now: number;
}) {
  if (!secret.trim()) throw new Error("SOCIAL_ID_SECRET is required");
  const notice = PULL_WALLET_NOTICE_EFFECTIVE_AT[network];
  if (notice === undefined) throw new Error(`No wallet notice date for ${network}`);
  const { db, tx } = openRecordFile({
    file,
    network,
    name: "social",
    exclusive: true,
    pragmas: "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;",
    migrations: [
      (db) => {
        db.exec(schema);
        stamp(db, network);
        db.prepare("INSERT INTO recorder VALUES (1,?,0,0,NULL,0,NULL)").run(now);
      },
    ],
    validate(db) {
      if (!matchesSchema(db, schema)) throw new Error("The social file does not match schema 1");
    },
    otherNetwork: networkGuard("social", "pulls", 1),
  });
  const state = () =>
    db.prepare("SELECT * FROM recorder").get() as {
      boundary: number;
      backfill_complete: number;
      cursor: number;
      watermark: number;
      sweep_end: number | null;
      reconciled: number | null;
    };
  const enqueue = db.prepare(`INSERT INTO pending(purchase,seen,retry)
 SELECT ?,?,0 WHERE NOT EXISTS (SELECT 1 FROM pulls WHERE purchase=?) ON CONFLICT DO NOTHING`);
  const forget = db.prepare("DELETE FROM pending WHERE purchase=?");
  const boundary = state().boundary;
  const awards = db.prepare("SELECT rule,subject,version,starts FROM firsts WHERE purchase=? ORDER BY rank");
  const project = (row: Row, displayName: string) =>
    publicPull(row, notice, awards.all(row.purchase) as First[], displayName);
  const projection = "SELECT p.*,j.grade AS judged_grade FROM pulls p LEFT JOIN judgments j USING(purchase)";
  return {
    network,
    close: () => db.close(),
    backup(dest: string) {
      db.prepare("VACUUM INTO ?").run(dest);
    },
    count: () => Number(db.prepare("SELECT count(*) AS n FROM pulls").get()?.n),
    state,
    batch: tx,
    enqueue(ids: string[], progress: ReturnType<typeof state>, at: number) {
      tx(() => {
        for (const id of ids) enqueue.run(id, at, id);
        db.prepare(
          "UPDATE recorder SET backfill_complete=?,cursor=?,reconciled=?,watermark=?,sweep_end=?",
        ).run(
          progress.backfill_complete,
          progress.cursor,
          progress.reconciled,
          progress.watermark,
          progress.sweep_end,
        );
      });
    },
    due(at: number) {
      return db
        .prepare("SELECT purchase,seen,alerted FROM pending WHERE retry<=? ORDER BY retry,rowid LIMIT 500")
        .all(at) as { purchase: string; seen: number; alerted: number }[];
    },
    defer(id: string, at: number, alerted: boolean, delivered?: number | null, mint?: string | null) {
      db.prepare(
        "UPDATE pending SET retry=?+min(3600000,10000 << min(attempts,9)),attempts=attempts+1,alerted=?,historical=?,mint=? WHERE purchase=?",
      ).run(at, Number(alerted), Number(delivered == null || delivered <= boundary), mint ?? null, id);
    },
    skip(id: string) {
      db.prepare("UPDATE pending SET retry=NULL WHERE purchase=?").run(id);
    },
    record(p: Purchase, s: PublicSession, owner: string | null, seen: number) {
      if (
        p.network !== network ||
        s.network !== network ||
        !s.depositToken ||
        !p.cardAddress ||
        !p.packType ||
        !p.cardName ||
        !p.wallet ||
        (s.page && !owner) ||
        p.deliveredAt === null ||
        p.card !== "delivered" ||
        p.wallet !== s.wallet
      )
        throw new Error("Incomplete delivery");
      const id = createHmac("sha256", secret).update(`pull:${network}:${p.id}`).digest("base64url");
      const delivered = p.deliveredAt;
      const backfilled = delivered <= boundary;
      const insert = db.prepare(`INSERT INTO pulls
 (purchase,public_id,network,mint,page,revision,owner,pack,address,name,picture,wallet,delivered,insured,backfilled,deadline,retry)
 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0) ON CONFLICT(purchase) DO NOTHING`);
      tx(() => {
        insert.run(
          p.id,
          id,
          network,
          s.depositToken,
          s.page?.id ?? null,
          s.page?.revision ?? null,
          owner,
          p.packType,
          p.cardAddress,
          p.cardName,
          p.cardImage,
          p.wallet,
          delivered,
          p.cardInsured,
          Number(backfilled),
          backfilled ? null : seen + 120000,
        );
        forget.run(p.id);
      });
    },
    unread(at: number) {
      db.prepare(`UPDATE pulls SET retry=NULL WHERE rowid IN (
        SELECT rowid FROM pulls WHERE retry>0 AND deadline<=? ORDER BY deadline LIMIT 500
      )`).run(at);
      const page = (backfilled: number, limit: number) =>
        db
          .prepare(
            "SELECT purchase,address,insured,retry,deadline FROM pulls WHERE backfilled=? AND retry<=? ORDER BY retry,rowid LIMIT ?",
          )
          .all(backfilled, at, limit) as {
          purchase: string;
          address: string;
          insured: number | null;
          retry: number;
          deadline: number | null;
        }[];
      const live = page(0, 4);
      return live.length === 4 ? live : live.concat(page(1, 4 - live.length));
    },
    facts(id: string, facts: AwardFacts | null, at: number) {
      db.prepare(
        `UPDATE pulls SET grade=?,franchise=?,character=?,facts_at=?,failures=failures+?,
          retry=CASE WHEN (deadline IS NULL AND failures<3) OR ? < deadline THEN ? END
          WHERE purchase=? AND facts_at IS NULL`,
      ).run(
        facts?.grade ?? null,
        facts?.franchise ?? null,
        facts?.character ?? null,
        facts ? at : null,
        Number(!facts),
        at + 30000,
        facts ? null : at + 30000,
        id,
      );
    },
    judge(at: number) {
      tx(() => {
        if (state().backfill_complete) judgeReady(db, at);
      });
    },
    list(mint: string, before: [number, string], displayName = "") {
      return db
        .prepare(
          `${projection} WHERE p.mint=? AND (delivered,public_id)<(?,?) ORDER BY delivered DESC,public_id DESC LIMIT 50`,
        )
        .all(mint, ...before)
        .map((r) => project(r, displayName));
    },
    one(id: string, displayName = "") {
      const row = db.prepare(`${projection} WHERE public_id=?`).get(id);
      return row ? project(row, displayName) : null;
    },
  };
}
