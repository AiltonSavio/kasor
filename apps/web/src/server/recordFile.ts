import {
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  linkSync,
  mkdtempSync,
  openSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { Network } from "@/lib/config";
import { applicationId, stamp } from "./recordStamp";

export type Row = Record<string, SQLInputValue>;
export const big = (v: SQLInputValue) =>
  v === null || v === undefined ? null : BigInt(v as number | bigint);
export const num = (v: SQLInputValue) => (v === null || v === undefined ? null : Number(v));
export const str = (v: SQLInputValue) => (v === null || v === undefined ? null : String(v));

export type Migration = (db: DatabaseSync, network: Network) => void;

type Options = {
  validate?: (db: DatabaseSync, version: number) => void;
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

// Reserving the partial name serializes publishers even when their clocks agree.
function backup(db: DatabaseSync, file: string, version: number, matchingStamp: number) {
  for (let time = Date.now(); ; time++) {
    const utc = new Date(time).toISOString().replaceAll(":", "-");
    const path = `${file}.v${version}.${utc}.bak`;
    const partial = `${path}.partial`;
    try {
      closeSync(openSync(partial, "wx", 0o600));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw error;
    }
    try {
      if (existsSync(path)) continue;
      db.prepare("VACUUM INTO ?").run(partial);
      // A retry may find a matching header on the source. Its rollback copy must be unstamped.
      if (matchingStamp) {
        const copy = new DatabaseSync(partial);
        try {
          if (applicationId(copy) !== matchingStamp) throw new Error("The snapshot's network changed");
          copy.exec("PRAGMA application_id = 0");
        } finally {
          copy.close();
        }
      }
      const snapshot = new DatabaseSync(partial, { readOnly: true });
      try {
        if (
          Number(snapshot.prepare("PRAGMA user_version").get()?.user_version) !== version ||
          applicationId(snapshot) !== 0
        )
          throw new Error(`Invalid backup for schema ${version}`);
      } finally {
        snapshot.close();
      }
      linkSync(partial, path);
      return;
    } finally {
      rmSync(partial, { force: true });
    }
  }
}

// A read-only SQLite connection can rebuild the shared WAL index. Let it do so
// beside a private copy, using only the durable main file and committed WAL frames.
function preflight(file: string, readBigInts: boolean, gate: (db: DatabaseSync) => void) {
  if (file === ":memory:" || !existsSync(file)) return;
  const source = realpathSync(file);
  const wal = `${source}-wal`;
  const dir =
    existsSync(wal) || existsSync(`${source}-shm`)
      ? mkdtempSync(join(dirname(source), ".record-check-"))
      : undefined;
  try {
    const path = dir ? join(dir, "records.sqlite") : source;
    if (dir) {
      copyFileSync(source, path, constants.COPYFILE_FICLONE);
      if (existsSync(wal)) copyFileSync(wal, `${path}-wal`, constants.COPYFILE_FICLONE);
    }
    const reader = new DatabaseSync(path, { readBigInts, readOnly: true });
    try {
      gate(reader);
    } finally {
      reader.close();
    }
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
}

export function openRecordFile(options: Options) {
  const { file, network, name, migrations } = options;
  const readBigInts = options.readBigInts ?? false;
  const dataVersion = (db: DatabaseSync) => db.prepare("PRAGMA data_version").get()?.data_version;
  const latest = migrations.length;
  const checkNetwork = (db: DatabaseSync, version: number) => {
    const other = options.otherNetwork(db, network, version);
    if (other !== undefined && other !== null)
      throw new Error(`The ${name} file holds ${String(other)} rows; this server is ${network}`);
  };

  function gate(db: DatabaseSync) {
    const before = dataVersion(db);
    const version = Number(db.prepare("PRAGMA user_version").get()?.user_version);
    if (version < 0 || version > latest)
      throw new Error(`The ${name} file has schema ${version}; this build reads ${latest}`);
    const fresh = version === 0 && !db.prepare("SELECT 1 FROM sqlite_schema LIMIT 1").get();
    const id = applicationId(db);
    if (fresh) {
      if (id !== 0) throw new Error(`The ${name} file has an unknown schema`);
    } else {
      if (version === 0 && !options.adopt) throw new Error(`The ${name} file has an unknown schema`);
      options.validate?.(db, version);
      checkNetwork(db, version);
    }
    if (before !== dataVersion(db)) throw new Error(`The ${name} file changed during migration`);
    return { before, version, fresh, id };
  }
  preflight(file, readBigInts, gate);

  const db = new DatabaseSync(file, { readBigInts });
  const tx = <T>(body: () => T) => transaction(db, body);
  try {
    // Recheck on the writer in case the file changed between connections.
    const initial = gate(db);
    // Switching journal modes can change data_version.
    db.exec(options.pragmas);
    const { before, version, fresh, id } = initial.before === dataVersion(db) ? initial : gate(db);
    const apply = (step: Migration, to: number) => {
      tx(() => {
        // Only commits on other connections change data_version.
        if (before !== dataVersion(db)) throw new Error(`The ${name} file changed during migration`);
        step(db, network);
        db.exec(`PRAGMA user_version = ${to}`);
        checkNetwork(db, to);
      });
    };

    if (fresh) {
      apply(migrations[0], latest);
    } else {
      for (let from = version; from < latest; from++) {
        const step = from === 0 ? options.adopt : migrations[from];
        if (!step) throw new Error(`The ${name} file has no migration from schema ${from}`);
        if (file !== ":memory:") backup(db, file, from, step === stamp ? id : 0);
        apply(step, from + 1);
      }
    }
    return { db, tx };
  } catch (error) {
    db.close();
    throw error;
  }
}
