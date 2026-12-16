import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

export function pendingIssues(file: string) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db
      .prepare(`SELECT id AS session,
 CASE WHEN json_extract(swap_issued, '$.sale.usdcOnly') = 1 THEN 'sale'
      WHEN json_extract(swap_issued, '$.sale') IS NOT NULL THEN 'sale-with-swap'
      ELSE 'swap' END AS kind,
 pending_swap AS signature
 FROM sessions WHERE pending_swap IS NOT NULL ORDER BY id`)
      .all();
  } finally {
    db.close();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const file = process.argv[2];
  if (!file) throw Error("Usage: pnpm exec tsx scripts/checkout-pending.ts <checkout.sqlite>");
  const rows = pendingIssues(file);
  console.log(JSON.stringify(rows, null, 2));
  if (rows.length) process.exitCode = 2;
}
