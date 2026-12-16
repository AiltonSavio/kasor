import { randomUUID } from "node:crypto";
import { renameSync, rmSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { Network } from "@/lib/config";

export type Row = Record<string, SQLInputValue>;
export const big = (v: SQLInputValue) =>
  v === null || v === undefined ? null : BigInt(v as number | bigint);
export const num = (v: SQLInputValue) => (v === null || v === undefined ? null : Number(v));
export const str = (v: SQLInputValue) => (v === null || v === undefined ? null : String(v));

export type Migration = (db: DatabaseSync, network: Network) => void;

type Options = {
  file: string;
  name: string;
  network: Network;
  pragmas: string;
  readBigInts?: boolean;
  /** The first step creates the current schema. Steps at index N upgrade version N to N + 1. */
  migrations: readonly [Migration, ...Migration[]];
  /** An existing unversioned schema must be checked and adopted explicitly. */
  adopt?: Migration;
  otherNetwork: (db: DatabaseSync, network: Network, version: number) => SQLInputValue | undefined;
};

function transaction<T>(db: DatabaseSync, body: () => T): T {
  if (db.isTransaction) return body();
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = body();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}

// VACUUM includes the WAL. Publish only a complete snapshot, including on a retry.
function backup(db: DatabaseSync, path: string) {
  const partial = `${path}.${randomUUID()}.partial`;
  try {
    db.prepare("VACUUM INTO ?").run(partial);
    renameSync(partial, path);
  } finally {
    rmSync(partial, { force: true });
  }
}

export function openRecordFile(options: Options) {
  const { file, network, name, migrations } = options;
  const db = new DatabaseSync(file, { readBigInts: options.readBigInts ?? false });
  const tx = <T>(body: () => T) => transaction(db, body);
  const checkNetwork = (version: number) => {
    const other = options.otherNetwork(db, network, version);
    if (other !== undefined && other !== null)
      throw new Error(`The ${name} file holds ${String(other)} rows; this server is ${network}`);
  };

  try {
    db.exec(options.pragmas);
    const dataVersion = () => db.prepare("PRAGMA data_version").get()?.data_version;
    const before = dataVersion();
    const version = Number(db.prepare("PRAGMA user_version").get()?.user_version);
    const latest = migrations.length;
    if (version < 0 || version > latest)
      throw new Error(`The ${name} file has schema ${version}; this build reads ${latest}`);
    const fresh = version === 0 && !db.prepare("SELECT 1 FROM sqlite_schema LIMIT 1").get();
    const apply = (step: Migration, to: number) => {
      tx(() => {
        // Only commits on other connections change data_version.
        if (before !== dataVersion()) throw new Error(`The ${name} file changed during migration`);
        step(db, network);
        db.exec(`PRAGMA user_version = ${to}`);
        checkNetwork(to);
      });
    };

    if (fresh) {
      apply(migrations[0], latest);
    } else {
      if (version === 0 && !options.adopt) throw new Error(`The ${name} file has an unknown schema`);
      checkNetwork(version);
      for (let from = version; from < latest; from++) {
        const step = from === 0 ? options.adopt : migrations[from];
        if (!step) throw new Error(`The ${name} file has no migration from schema ${from}`);
        if (file !== ":memory:") backup(db, `${file}.v${from}.bak`);
        apply(step, from + 1);
      }
    }
    return { db, tx };
  } catch (error) {
    db.close();
    throw error;
  }
}
