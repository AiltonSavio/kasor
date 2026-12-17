import { createHmac } from "node:crypto";
import { shortAddress } from "@/lib/accountMenu";
import type { Network } from "@/lib/config";
import type { PublicSession } from "../checkout/store";
import type { Purchase } from "../purchases/store";
import { num, openRecordFile, type Row, str } from "../recordFile";
import { matchesSchema, networkGuard, stamp } from "../recordStamp";
import type { AwardFacts } from "./facts";

const schema = `
CREATE TABLE recorder (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  boundary INTEGER NOT NULL, notice INTEGER NOT NULL, cursor INTEGER NOT NULL, reconciled INTEGER,
  watermark INTEGER NOT NULL, sweep_end INTEGER
);
CREATE TABLE pending (
  purchase TEXT PRIMARY KEY NOT NULL, seen INTEGER NOT NULL,
  retry INTEGER, attempts INTEGER NOT NULL DEFAULT 0, alerted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX pending_due ON pending(retry) WHERE retry IS NOT NULL;
CREATE TABLE pulls (
  purchase TEXT PRIMARY KEY NOT NULL, public_id TEXT NOT NULL UNIQUE,
  network TEXT NOT NULL, mint TEXT NOT NULL, page TEXT, revision INTEGER, owner TEXT,
  pack TEXT NOT NULL, address TEXT NOT NULL, name TEXT, picture TEXT,
  wallet TEXT NOT NULL, delivered INTEGER NOT NULL, insured REAL,
  backfilled INTEGER NOT NULL, deadline INTEGER NOT NULL, sequence INTEGER,
  grade REAL, franchise TEXT, character TEXT, facts_at INTEGER, retry INTEGER,
  UNIQUE(network,mint,sequence)
);
CREATE INDEX feed ON pulls(mint,delivered,public_id);
CREATE INDEX unread ON pulls(retry) WHERE retry IS NOT NULL;
`;

function publicPull(r: Row, notice: number) {
  return {
    id: String(r.public_id),
    mint: String(r.mint),
    pack: String(r.pack),
    card: { address: String(r.address), name: str(r.name), imageUrl: str(r.picture) },
    deliveredAt: Number(r.delivered),
    backfilled: Boolean(r.backfilled),
    wallet: Number(r.delivered) < notice ? "an early buyer" : shortAddress(String(r.wallet)),
    facts: {
      grade: num(r.grade),
      franchise: str(r.franchise),
      character: str(r.character),
      insuredValue: num(r.insured),
    } satisfies AwardFacts,
  };
}

export type SocialStore = ReturnType<typeof openSocial>;
export function openSocial({
  file,
  network,
  secret,
  noticeFrom,
  now,
}: {
  file: string;
  network: Network;
  secret: string;
  noticeFrom: string;
  now: number;
}) {
  if (!secret.trim()) throw new Error("SOCIAL_ID_SECRET is required");
  const notice = Date.parse(noticeFrom);
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(noticeFrom) ||
    !Number.isFinite(notice) ||
    new Date(noticeFrom.slice(0, 10)).toISOString().slice(0, 10) !== noticeFrom.slice(0, 10)
  )
    throw new Error("SOCIAL_NOTICE_FROM requires an ISO timestamp with time zone");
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
        db.prepare("INSERT INTO recorder VALUES (1,?,?,0,NULL,0,NULL)").run(now, notice);
      },
    ],
    validate(db) {
      if (!matchesSchema(db, schema)) throw new Error("The social file does not match schema 1");
    },
    otherNetwork(db, net, version) {
      const other = networkGuard("social", "pulls", 1)(db, net, version);
      if (other) return other;
      if (db.prepare("SELECT notice FROM recorder").get()?.notice !== notice)
        throw new Error("SOCIAL_NOTICE_FROM differs from the social file");
      return undefined;
    },
  });
  const state = () =>
    db.prepare("SELECT * FROM recorder").get() as {
      boundary: number;
      cursor: number;
      watermark: number;
      sweep_end: number | null;
      reconciled: number | null;
    };
  const enqueue = db.prepare(`INSERT INTO pending(purchase,seen,retry)
 SELECT ?,?,0 WHERE NOT EXISTS (SELECT 1 FROM pulls WHERE purchase=?) ON CONFLICT DO NOTHING`);
  const forget = db.prepare("DELETE FROM pending WHERE purchase=?");
  const boundary = state().boundary;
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
        db.prepare("UPDATE recorder SET cursor=?,reconciled=?,watermark=?,sweep_end=?").run(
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
    defer(id: string, at: number, alerted: boolean) {
      db.prepare(
        "UPDATE pending SET retry=?+min(3600000,10000 << min(attempts,9)),attempts=attempts+1,alerted=? WHERE purchase=?",
      ).run(at, Number(alerted), id);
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
          seen + 120000,
        );
        forget.run(p.id);
      });
    },
    unread(at: number) {
      return db
        .prepare(
          "SELECT purchase,address,insured,retry,deadline FROM pulls WHERE retry<=? ORDER BY retry,rowid LIMIT 4",
        )
        .all(at) as {
        purchase: string;
        address: string;
        insured: number | null;
        retry: number;
        deadline: number;
      }[];
    },
    facts(id: string, facts: AwardFacts | null, at: number) {
      db.prepare(
        "UPDATE pulls SET grade=?,franchise=?,character=?,facts_at=?,retry=CASE WHEN ? < deadline THEN ? END WHERE purchase=? AND facts_at IS NULL",
      ).run(
        facts?.grade ?? null,
        facts?.franchise ?? null,
        facts?.character ?? null,
        facts ? at : null,
        at + 30000,
        facts ? null : at + 30000,
        id,
      );
    },
    list(mint: string, before: [number, string]) {
      return db
        .prepare(
          "SELECT * FROM pulls WHERE mint=? AND (delivered,public_id)<(?,?) ORDER BY delivered DESC,public_id DESC LIMIT 50",
        )
        .all(mint, ...before)
        .map((r) => publicPull(r, notice));
    },
    one(id: string) {
      const row = db.prepare("SELECT * FROM pulls WHERE public_id=?").get(id);
      return row ? publicPull(row, notice) : null;
    },
  };
}
