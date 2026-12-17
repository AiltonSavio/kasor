import type { DatabaseSync } from "node:sqlite";
import { num, type Row, str } from "../recordFile";
import { rulesAt } from "./firsts";

export function judgeReady(
  db: DatabaseSync,
  at: number,
  alert?: (event: string, detail: Record<string, unknown>) => void,
  stopped = new Set<string>(),
) {
  const dayAgo = at - 86400000;
  const expired = db
    .prepare(`INSERT INTO exclusions(purchase,mint,reason,excluded_at)
    SELECT purchase,mint,'judgment-failed',? FROM pulls
    WHERE sequence IS NULL AND failed_at<=? AND catchup IS NOT NULL
    ON CONFLICT DO NOTHING RETURNING purchase`)
    .all(at, dayAgo);
  for (const { purchase } of expired) {
    db.prepare("UPDATE pulls SET judge_retry=? WHERE purchase=?").run(at + 10000, purchase);
    alert?.("judgment-excluded", { purchase });
  }
  const ready = db
    .prepare(`SELECT p.*,catchup IS NOT NULL AS historical FROM pulls p
 WHERE p.sequence IS NULL AND (p.judge_retry IS NULL OR p.judge_retry<=?)
 AND (p.facts_at IS NOT NULL OR p.cutoff<=?)
 AND NOT EXISTS (
   SELECT 1 FROM pulls b WHERE b.network=p.network AND b.mint=p.mint
   AND b.sequence IS NULL AND b.catchup IS NOT NULL
   AND ((b.facts_at IS NULL AND b.cutoff>?) OR (b.judge_retry>? AND b.failed_at>?))
   AND (b.delivered,b.purchase)<(p.delivered,p.purchase)
 )
 AND NOT EXISTS (SELECT 1 FROM pending u WHERE u.retry IS NOT NULL AND u.alerted=0 AND u.mint=p.mint
   AND u.seen>? AND (u.delivered,u.purchase)<(p.delivered,p.purchase))
 ORDER BY historical DESC, CASE WHEN historical THEN delivered ELSE min(coalesce(facts_at,cutoff),cutoff) END,
 CASE WHEN historical THEN purchase ELSE rowid END LIMIT 500`)
    .all(at, at, at, at, dayAgo, dayAgo);
  for (const p of ready) {
    if (stopped.has(String(p.mint))) continue;
    db.exec("SAVEPOINT judgment");
    try {
      judge(db, p, at);
    } catch (error) {
      db.exec("ROLLBACK TO judgment");
      if (!alert) throw error;
      const failedAt = num(p.failed_at) ?? at;
      if (p.historical && failedAt > dayAgo) stopped.add(String(p.mint));
      db.prepare(`UPDATE pulls SET judge_retry=min(?+min(3600000,10000 << min(judge_failures,9)),?),
       failed_at=?,judge_failures=judge_failures+1 WHERE purchase=?`).run(
        at,
        failedAt <= dayAgo ? at + 3600000 : failedAt + 86400000,
        failedAt,
        p.purchase,
      );
      alert("judgment-failed", { purchase: p.purchase, error: String(error) });
    } finally {
      db.exec("RELEASE judgment");
    }
  }
}

function judge(db: DatabaseSync, p: Row, at: number) {
  const { network, mint, purchase } = p;
  const claimed = db
    .prepare(`UPDATE pulls SET sequence=(
   SELECT coalesce(max(sequence),0)+1 FROM pulls WHERE network=? AND mint=?
 ) WHERE purchase=? AND sequence IS NULL RETURNING sequence`)
    .get(network, mint, purchase);
  if (!claimed) return;
  const sequence = Number(claimed.sequence);
  const eligible = p.owner !== p.wallet;
  const known = p.facts_at !== null && Number(p.facts_at) <= Number(p.cutoff);
  const facts = {
    grade: known ? num(p.grade) : null,
    franchise: known ? str(p.franchise) : null,
    character: known ? str(p.character) : null,
    insuredValue: num(p.insured),
  };
  const best = num(
    db
      .prepare("SELECT max(insured) AS best FROM judgments WHERE network=? AND mint=? AND eligible=1")
      .get(network, mint)?.best ?? null,
  );
  db.prepare("INSERT INTO judgments VALUES (?,?,?,?,?,?,?,?,?)").run(
    purchase,
    network,
    mint,
    at,
    Number(eligible),
    facts.grade,
    facts.franchise,
    facts.character,
    num(p.insured),
  );
  if (eligible) {
    const award = db.prepare(`INSERT INTO firsts VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT(network,mint,rule,subject) DO NOTHING`);
    for (const [rank, rule] of rulesAt(sequence).entries()) {
      const subject = rule.subject(facts, sequence, best);
      if (subject !== null)
        award.run(network, mint, rule.id, subject, rule.version, rule.starts, rank, purchase);
    }
  }
  if (p.catchup === null || Number(p.delivered) >= Number(p.catchup) - 600000)
    db.prepare("INSERT INTO notices(purchase) VALUES (?)").run(purchase);
}
