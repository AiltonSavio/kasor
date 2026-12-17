import type { DatabaseSync } from "node:sqlite";
import { num, type Row, str } from "../recordFile";
import { rulesAt } from "./firsts";

export const WAIT_MS = 24 * 60 * 60 * 1000;

// p is the candidate Pull. Pending purchases and unjudged catch-up Pulls share one ordering and age limit.
function blockersForPull() {
  return `SELECT purchase FROM (
    SELECT mint,delivered,purchase,seen FROM pending WHERE retry IS NOT NULL AND alerted=0
    UNION ALL
    SELECT mint,delivered,purchase,seen FROM pulls WHERE network=p.network AND sequence IS NULL AND catchup IS NOT NULL
      AND ((facts_at IS NULL AND cutoff>$now) OR judge_retry>$turn)
  ) AS earlier
  WHERE earlier.mint=p.mint AND (earlier.delivered,earlier.purchase)<(p.delivered,p.purchase)
    AND earlier.seen>$since AND p.seen>$since`;
}

export function judgeReady(
  db: DatabaseSync,
  at: number,
  alert?: (event: string, detail: Record<string, unknown>) => void,
  turn = at,
) {
  const times = { $now: at, $since: at - WAIT_MS };
  const excludeFailed = () => {
    const expired = db
      .prepare(`INSERT INTO exclusions(purchase,seen,mint,reason,excluded_at)
      SELECT purchase,seen,mint,'judgment-failed',$now FROM pulls
      WHERE sequence IS NULL AND judge_retry IS NOT NULL AND seen<=$since AND catchup IS NOT NULL
      ON CONFLICT DO NOTHING RETURNING purchase`)
      .all(times);
    for (const { purchase } of expired) {
      db.prepare("UPDATE pulls SET judge_retry=? WHERE purchase=?").run(at + 10000, purchase);
      alert?.("judgment-excluded", { purchase });
    }
  };
  excludeFailed();
  const scan = { ...times, $turn: turn };
  const ready = db
    .prepare(`SELECT p.*,catchup IS NOT NULL AS historical FROM pulls p
    WHERE p.sequence IS NULL AND (p.judge_retry IS NULL OR p.judge_retry<=$turn)
    AND (p.facts_at IS NOT NULL OR p.cutoff<=$now)
    AND NOT EXISTS (${blockersForPull()})
    ORDER BY historical DESC, CASE WHEN historical THEN delivered ELSE min(coalesce(facts_at,cutoff),cutoff) END,
    CASE WHEN historical THEN purchase ELSE rowid END LIMIT 500`)
    .all(scan);

  const changed = new Set<string>();
  const blocked = db.prepare(`SELECT 1 FROM pulls p WHERE p.purchase=? AND EXISTS (${blockersForPull()})`);
  for (const p of ready) {
    if (changed.has(String(p.mint)) && blocked.get(scan, p.purchase)) continue;
    db.exec("SAVEPOINT judgment");
    try {
      judge(db, p, at);
    } catch (error) {
      db.exec("ROLLBACK TO judgment");
      if (!alert) throw error;
      changed.add(String(p.mint));
      db.prepare(`UPDATE pulls SET judge_retry=?+min(3600000,10000 << min(judge_failures,9)),
        judge_failures=judge_failures+1 WHERE purchase=?`).run(at, p.purchase);
      alert("judgment-failed", { purchase: p.purchase, error: String(error) });
    } finally {
      db.exec("RELEASE judgment");
    }
  }
  if (changed.size) excludeFailed();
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
