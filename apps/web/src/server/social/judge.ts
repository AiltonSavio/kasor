import type { DatabaseSync } from "node:sqlite";
import { num, type Row, str } from "../recordFile";
import { rules } from "./firsts";

export function judgeReady(db: DatabaseSync, at: number) {
  const ready = db
    .prepare(`SELECT p.* FROM pulls p
 WHERE p.sequence IS NULL AND (p.retry IS NULL OR p.deadline IS NOT NULL)
 AND (p.backfilled=1 OR p.facts_at IS NOT NULL OR p.deadline<=?)
 AND NOT EXISTS (
   SELECT 1 FROM pulls b WHERE b.network=p.network AND b.mint=p.mint
   AND b.sequence IS NULL AND b.backfilled=1 AND b.retry IS NOT NULL
   AND (p.backfilled=0 OR (b.delivered,b.purchase)<(p.delivered,p.purchase))
 )
 AND NOT EXISTS (SELECT 1 FROM pending WHERE retry IS NOT NULL AND historical=1 AND (mint IS NULL OR mint=p.mint))
 ORDER BY backfilled DESC, CASE WHEN backfilled THEN delivered ELSE min(coalesce(facts_at,deadline),deadline) END,
 CASE WHEN backfilled THEN purchase ELSE rowid END LIMIT 500`)
    .all(at);
  for (const p of ready) judge(db, p, at);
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
  const known = p.facts_at !== null && (p.deadline === null || Number(p.facts_at) <= Number(p.deadline));
  // The purchase value sets the bar even when no Card record arrived in time to earn a record.
  const facts = {
    grade: known ? num(p.grade) : null,
    franchise: known ? str(p.franchise) : null,
    character: known ? str(p.character) : null,
    insuredValue: known ? num(p.insured) : null,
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
    for (const [rank, rule] of rules.entries()) {
      if (sequence < rule.starts) continue;
      const subject = rule.subject(facts, sequence, best);
      if (subject !== null)
        award.run(network, mint, rule.id, subject, rule.version, rule.starts, rank, purchase);
    }
  }
  if (!p.backfilled) db.prepare("INSERT INTO notices(purchase) VALUES (?)").run(purchase);
}
