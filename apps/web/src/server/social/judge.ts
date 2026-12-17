import type { DatabaseSync } from "node:sqlite";
import { num, type Row, str } from "../recordFile";
import { rulesAt } from "./firsts";

export function judgeReady(
  db: DatabaseSync,
  at: number,
  started: number,
  alert?: (event: string, detail: Record<string, unknown>) => void,
) {
  const ready = db
    .prepare(`SELECT p.*,delivered < ? AS historical FROM pulls p
 WHERE p.sequence IS NULL AND (p.judge_retry IS NULL OR p.judge_retry<=?)
 AND (p.facts_at IS NOT NULL OR p.cutoff<=?)
 AND NOT EXISTS (
   SELECT 1 FROM pulls b WHERE b.network=p.network AND b.mint=p.mint
   AND b.sequence IS NULL AND b.delivered<? AND b.facts_at IS NULL AND b.cutoff>?
   AND (b.delivered,b.purchase)<(p.delivered,p.purchase)
 )
 AND NOT EXISTS (SELECT 1 FROM pending WHERE retry IS NOT NULL AND alerted=0 AND mint=p.mint)
 ORDER BY historical DESC, CASE WHEN historical THEN delivered ELSE min(coalesce(facts_at,cutoff),cutoff) END,
 CASE WHEN historical THEN purchase ELSE rowid END LIMIT 500`)
    .all(started, at, at, started, at);
  for (const p of ready) {
    db.exec("SAVEPOINT judgment");
    try {
      judge(db, p, at, started);
    } catch (error) {
      db.exec("ROLLBACK TO judgment");
      if (!alert) throw error;
      db.prepare(
        "UPDATE pulls SET judge_retry=?+min(3600000,10000 << min(judge_failures,9)),judge_failures=judge_failures+1 WHERE purchase=?",
      ).run(at, p.purchase);
      alert("judgment-failed", { purchase: p.purchase, error: String(error) });
    } finally {
      db.exec("RELEASE judgment");
    }
  }
}

function judge(db: DatabaseSync, p: Row, at: number, started: number) {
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
  if (Number(p.delivered) >= started - 600000)
    db.prepare("INSERT INTO notices(purchase) VALUES (?)").run(purchase);
}
