import { DatabaseSync } from "node:sqlite";
import type { Network } from "@/lib/config";

// SQLite reserves application_id in the file header. KASD and KASM distinguish even empty files.
const ids = { devnet: 0x4b415344, mainnet: 0x4b41534d };

export const networkId = (network: Network) => ids[network];

export function applicationId(db: DatabaseSync) {
  return Number(db.prepare("PRAGMA application_id").get()?.application_id);
}
export function stamp(db: DatabaseSync, network: Network) {
  db.exec(`PRAGMA application_id = ${ids[network]}`);
}

export function networkGuard(
  name: string,
  table: "sessions" | "pages" | "purchases",
  stampedAt: number,
  options?: { allowUnstamped: number },
) {
  return (db: DatabaseSync, network: Network, version: number) => {
    const networks = db.prepare(`SELECT DISTINCT network FROM ${table} LIMIT 2`).all();
    if (networks.length > 1) throw new Error(`The ${name} file holds rows from both devnet and mainnet`);
    const id = applicationId(db);
    if (id !== 0 && id !== ids[network]) {
      if (id === ids.devnet) return "devnet";
      if (id === ids.mainnet) return "mainnet";
      throw new Error(`The ${name} file has an unknown network stamp`);
    }
    if (!id && version >= stampedAt && version !== options?.allowUnstamped)
      throw new Error(`The ${name} file lacks its network stamp`);
    if (id && version < stampedAt - 1) throw new Error(`The ${name} file has a premature network stamp`);
    const row = networks[0]?.network;
    return row === network ? undefined : row;
  };
}

function catalog(db: DatabaseSync) {
  return JSON.stringify(
    db
      .prepare("SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name")
      .all()
      .map(({ sql, ...entry }) => ({
        ...entry,
        // RENAME quotes the table name. Keep quoted literals intact, including spaces in trigger messages.
        sql:
          typeof sql === "string"
            ? sql
                .replace(/^CREATE TABLE "sessions" /, "CREATE TABLE sessions ")
                .match(/'(?:''|[^'])*'|\w+|[^\s]/g)
            : null,
      })),
  );
}

export function matchesSchema(db: DatabaseSync, ...schemas: string[]) {
  const actual = catalog(db);
  return schemas.some((sql) => {
    const expected = new DatabaseSync(":memory:");
    try {
      expected.exec(sql);
      return catalog(expected) === actual;
    } finally {
      expected.close();
    }
  });
}
