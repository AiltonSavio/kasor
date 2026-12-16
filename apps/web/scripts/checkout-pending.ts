import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

import { validateCheckout } from "../src/server/checkout/store";

export function pendingIssues(file: string) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    // Inspect the live file without upgrading it, including during rollback to main.
    const version = Number(db.prepare("PRAGMA user_version").get()?.user_version);
    if (version < 3 || version > 8) throw Error(`Cannot check pending issues in checkout schema ${version}`);
    validateCheckout(db, version);
    return db
      .prepare(`SELECT id AS session,
 CASE WHEN json_extract(swap_issued, '$.sale.usdcOnly') = 1 THEN 'sale'
      WHEN json_extract(swap_issued, '$.sale') IS NOT NULL THEN 'sale-with-swap'
      ELSE 'swap' END AS kind,
 pending_swap AS signature
 FROM sessions WHERE pending_swap IS NOT NULL
 UNION ALL
 SELECT id, 'reported-app-sale', pending_sale FROM sessions
 WHERE kind = 'app' AND pending_sale IS NOT NULL
 ORDER BY session`)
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
