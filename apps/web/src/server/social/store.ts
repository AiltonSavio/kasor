import { createHmac } from "node:crypto";
import type { Network } from "@/lib/config";
import { PULL_WALLET_NOTICE_EFFECTIVE_AT } from "@/lib/pullNotice";
import type { PublicSession } from "../checkout/store";
import type { Purchase } from "../purchases/store";
import { openRecordFile, type Row } from "../recordFile";
import { matchesSchema, networkGuard, stamp } from "../recordStamp";
import type { AwardFacts } from "./facts";
import type { First } from "./firsts";
import { judgeReady, WAIT_MS } from "./judge";
import { publicPull } from "./read";

const schema = `
CREATE TABLE recorder (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  started INTEGER NOT NULL, time_floor INTEGER NOT NULL, start_cursor INTEGER, last_queued TEXT, caught_up INTEGER NOT NULL DEFAULT 0,
  boundary INTEGER NOT NULL, backfill_complete INTEGER NOT NULL CHECK(backfill_complete IN (0,1)), cursor INTEGER NOT NULL, reconciled INTEGER,
  watermark INTEGER NOT NULL, sweep_end INTEGER
);
CREATE TABLE starts (instant INTEGER PRIMARY KEY);
CREATE TABLE pending (
  purchase TEXT PRIMARY KEY NOT NULL, seen INTEGER NOT NULL, mint TEXT, delivered INTEGER,
  retry INTEGER, attempts INTEGER NOT NULL DEFAULT 0, alerted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX pending_due ON pending(retry) WHERE retry IS NOT NULL;
CREATE INDEX unresolved ON pending(mint,delivered,purchase) WHERE retry IS NOT NULL AND alerted=0;
CREATE TABLE exclusions (
 purchase TEXT PRIMARY KEY NOT NULL, seen INTEGER NOT NULL, mint TEXT, reason TEXT NOT NULL, excluded_at INTEGER NOT NULL
);
CREATE TABLE pulls (
  purchase TEXT PRIMARY KEY NOT NULL, seen INTEGER NOT NULL, public_id TEXT NOT NULL UNIQUE,
  network TEXT NOT NULL, mint TEXT NOT NULL, page TEXT, revision INTEGER, owner TEXT,
  pack TEXT NOT NULL, address TEXT NOT NULL, name TEXT, picture TEXT,
  wallet TEXT NOT NULL, delivered INTEGER NOT NULL, insured REAL,
  backfilled INTEGER NOT NULL, catchup INTEGER, sequence INTEGER,
  grade REAL, franchise TEXT, character TEXT, facts_at INTEGER, retry INTEGER, cutoff INTEGER NOT NULL,
  display_name TEXT, display_picture TEXT, judge_retry INTEGER, judge_failures INTEGER NOT NULL DEFAULT 0,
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
CREATE INDEX failed_judgments ON pulls(seen) WHERE sequence IS NULL AND judge_retry IS NOT NULL;
CREATE INDEX unjudged ON pulls(network,mint,delivered,purchase) WHERE sequence IS NULL;
CREATE INDEX waiting ON pulls(network,mint,delivered,purchase) WHERE sequence IS NULL AND catchup IS NOT NULL;
CREATE INDEX expiring ON pulls(cutoff) WHERE retry IS NOT NULL;
CREATE INDEX unread ON pulls(retry) WHERE retry IS NOT NULL;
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
        db.prepare(`INSERT INTO recorder(singleton,started,time_floor,boundary,backfill_complete,cursor,watermark)
         VALUES(1,?,?,?,0,0,0)`).run(now, now, now);
      },
    ],
    validate(db) {
      if (!matchesSchema(db, schema)) throw new Error("The social file does not match schema 1");
    },
    otherNetwork: networkGuard("social", "pulls", 1),
  });
  const advance = db.prepare("UPDATE recorder SET time_floor=max(time_floor,?) RETURNING time_floor");
  const clock = (at: number) => Number(advance.get(at)?.time_floor);
  tx(() => {
    const started = clock(now);
    db.prepare(`UPDATE recorder SET started=?,
      last_queued=CASE WHEN caught_up=0 THEN last_queued END,caught_up=0`).run(started);
    db.prepare("INSERT OR IGNORE INTO starts VALUES (?)").run(started);
    db.prepare("UPDATE pulls SET catchup=? WHERE sequence IS NULL AND catchup IS NULL AND delivered<?").run(
      started,
      started,
    );
  });
  const state = () =>
    db.prepare("SELECT * FROM recorder").get() as {
      started: number;
      start_cursor: number | null;
      last_queued: string | null;
      caught_up: number;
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
  const awards = db.prepare(`SELECT rule,subject,version,starts,
    CASE rule WHEN 'character' THEN character WHEN 'franchise' THEN franchise ELSE subject END AS display
    FROM firsts JOIN judgments USING(purchase) WHERE purchase=? ORDER BY rank`);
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
    clock,
    startup(target: number) {
      db.prepare(`UPDATE recorder SET caught_up=0,
        start_cursor=CASE WHEN cursor<start_cursor AND start_cursor<=$target THEN start_cursor ELSE $target END,
        last_queued=CASE WHEN cursor=$target THEN last_queued END`).run({ $target: target });
    },
    // No community can judge until the interrupted sweep is finished and every delivery
    // through the saved startup event has had its first lookup.
    finishScan() {
      const progress = state();
      if (
        progress.caught_up ||
        !progress.backfill_complete ||
        progress.sweep_end !== null ||
        progress.start_cursor === null ||
        progress.cursor < progress.start_cursor
      )
        return;
      const last =
        progress.last_queued ??
        db.prepare("SELECT purchase FROM pending WHERE retry=0 ORDER BY rowid DESC LIMIT 1").get()?.purchase;
      const waiting =
        last !== undefined && !!db.prepare("SELECT 1 FROM pending WHERE purchase=? AND retry=0").get(last);
      db.prepare("UPDATE recorder SET last_queued=?,caught_up=?").run(last ?? null, Number(!waiting));
    },
    due(at: number) {
      const read = (where: string, limit: number) =>
        db
          .prepare(
            `SELECT purchase,seen,alerted FROM pending WHERE retry<=? AND ${where} ORDER BY retry,rowid LIMIT ?`,
          )
          .all(at, limit) as { purchase: string; seen: number; alerted: number }[];
      const retries = read("retry>0", 500);
      const fresh = read("retry=0", 500 - Math.min(100, retries.length));
      return [...retries.slice(0, 500 - fresh.length), ...fresh];
    },
    defer(
      id: string,
      at: number,
      exclude: boolean,
      mint?: string | null,
      reason = "unresolved-binding",
      delivered?: number | null,
    ) {
      if (exclude)
        db.prepare(
          `INSERT OR IGNORE INTO exclusions SELECT purchase,seen,coalesce(?,mint),?,? FROM pending WHERE purchase=?`,
        ).run(mint ?? null, reason, at, id);
      db.prepare(`UPDATE pending SET retry=min(?+min(3600000,10000 << min(attempts,9)), CASE WHEN ? THEN ? ELSE seen+? END),
        attempts=attempts+1,alerted=max(alerted,?),mint=coalesce(?,mint),delivered=coalesce(?,delivered) WHERE purchase=?`).run(
        at,
        Number(exclude),
        at + 3600000,
        WAIT_MS,
        Number(exclude),
        mint ?? null,
        delivered ?? null,
        id,
      );
    },
    skip(id: string) {
      db.prepare("UPDATE pending SET retry=NULL WHERE purchase=?").run(id);
    },
    record(p: Purchase, s: PublicSession, owner: string | null, seen: number, queued = seen) {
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
 (purchase,seen,public_id,network,mint,page,revision,owner,pack,address,name,picture,wallet,delivered,insured,backfilled,catchup,cutoff,retry)
 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,(SELECT min(instant) FROM starts WHERE instant>?),?,0) ON CONFLICT(purchase) DO NOTHING`);
      tx(() => {
        insert.run(
          p.id,
          seen,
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
          delivered,
          backfilled ? queued + 1800000 : seen + 120000,
        );
        forget.run(p.id);
      });
    },
    unread(at: number) {
      at = clock(at);
      const page = (where: string, order = "retry,rowid") =>
        db
          .prepare(`SELECT purchase,address,insured,retry,cutoff,backfilled
        FROM pulls WHERE retry<=? AND ${where} ORDER BY ${order} LIMIT 4`)
          .all(at, at) as {
          purchase: string;
          address: string;
          insured: number | null;
          retry: number;
          cutoff: number;
          backfilled: number;
        }[];
      const live = page("catchup IS NULL AND backfilled=0 AND retry>0 AND cutoff>?");
      const historical = "(catchup IS NOT NULL OR backfilled=1) AND cutoff>?";
      const oldest = page(historical, "delivered,purchase")[0];
      const display = page("cutoff<?", "cutoff,rowid");
      const fresh = page("retry=0 AND catchup IS NULL AND backfilled=0 AND cutoff>=?");
      const other = page(historical).filter((row) => row.purchase !== oldest?.purchase);
      const reserved = [live[0], fresh[0], oldest, display[0]].filter((row) => row !== undefined);
      const retries = [...live.slice(1), ...other.filter((row) => row.retry > 0)].sort(
        (a, b) => a.retry - b.retry,
      );
      return [
        ...reserved,
        ...retries,
        ...fresh.slice(1),
        ...other.filter((row) => !row.retry),
        ...display.slice(1),
      ].slice(0, 4);
    },
    retryFacts(id: string, at: number, requestedAt = at) {
      at = clock(at);
      db.prepare(
        "UPDATE pulls SET retry=CASE WHEN ?<=cutoff THEN min(?,cutoff+1) END WHERE purchase=? AND facts_at IS NULL",
      ).run(requestedAt, at + 30000, id);
    },
    facts(id: string, facts: AwardFacts | null, at: number, record?: unknown, requestedAt = at) {
      at = clock(at);
      const card = record as { itemName?: unknown; frontImage?: unknown } | null;
      const name = typeof card?.itemName === "string" ? card.itemName.trim() : null;
      const picture =
        typeof card?.frontImage === "string" && card.frontImage.startsWith("https://")
          ? card.frontImage
          : null;
      db.prepare(`UPDATE pulls SET grade=?,franchise=?,character=?,facts_at=?,
        display_name=CASE WHEN ?>cutoff THEN ? END,display_picture=CASE WHEN ?>cutoff THEN ? END,
        retry=CASE WHEN ?<=cutoff AND ? THEN min(?,cutoff+1) END WHERE purchase=? AND facts_at IS NULL`).run(
        facts?.grade ?? null,
        facts?.franchise ?? null,
        facts?.character ?? null,
        facts ? at : null,
        at,
        name || null,
        at,
        picture,
        requestedAt,
        Number(!facts),
        at + 30000,
        id,
      );
    },
    judge(at: number, alert?: (event: string, detail: Record<string, unknown>) => void, turn?: number) {
      tx(() => {
        if (state().caught_up) judgeReady(db, clock(at), alert, turn);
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
