import {
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  fsyncSync,
  linkSync,
  mkdtempSync,
  openSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { Network } from "@/lib/config";
import { applicationId, networkId, stamp } from "./recordStamp";

export type Row = Record<string, SQLInputValue>;
export const big = (v: SQLInputValue) =>
  v === null || v === undefined ? null : BigInt(v as number | bigint);
export const num = (v: SQLInputValue) => (v === null || v === undefined ? null : Number(v));
export const str = (v: SQLInputValue) => (v === null || v === undefined ? null : String(v));

export type Migration = (db: DatabaseSync, network: Network) => void;

type Options = {
  syncBackup?: (fd: number) => void;
  exclusive?: boolean;
  /** Files whose first version predates the network header, readable by the same version after stamping. */
  adoptV1?: { complete: (db: DatabaseSync) => boolean; prepare: Migration };
  /** A released schema can also need a header or table update without changing its version. */
  completeVersion?: { version: number; step: (db: DatabaseSync) => Migration | undefined };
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

function transaction<T>(db: DatabaseSync, body: () => T, exclusive = false): T {
  if (db.isTransaction) return body();
  db.exec(exclusive ? "BEGIN EXCLUSIVE" : "BEGIN IMMEDIATE");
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
function backup(db: DatabaseSync, options: Options, version: number, beforeStamp = false) {
  const { file, network, syncBackup: sync = fsyncSync } = options;
  if (file === ":memory:") return;
  const sourceId = applicationId(db);
  if (sourceId && sourceId !== networkId(network)) throw new Error(`Invalid backup for schema ${version}`);
  function flush(path: string) {
    const fd = openSync(path, "r");
    try {
      sync(fd);
    } finally {
      closeSync(fd);
    }
  }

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
      // A retry of the stamp step needs a rollback copy readable as the pre-stamp schema.
      const clearStamp = beforeStamp && sourceId !== 0;
      const snapshot = new DatabaseSync(partial, { readOnly: !clearStamp });
      try {
        if (
          Number(snapshot.prepare("PRAGMA user_version").get()?.user_version) !== version ||
          applicationId(snapshot) !== sourceId
        )
          throw new Error(`Invalid backup for schema ${version}`);
        if (clearStamp) {
          snapshot.exec("PRAGMA application_id = 0");
          if (applicationId(snapshot) !== 0) throw new Error(`Invalid backup for schema ${version}`);
        }
      } finally {
        snapshot.close();
      }
      flush(partial);
      linkSync(partial, path);
      flush(dirname(path));
      return;
    } finally {
      rmSync(partial, { force: true });
    }
  }
}

// Even a read-only WAL connection can create sidecars or rebuild the shared
// index. Keep that work in a private directory for exclusive owners.
function preflight(file: string, readBigInts: boolean, gate: (db: DatabaseSync) => void, exclusive = false) {
  if (file === ":memory:" || !existsSync(file)) return;
  const source = realpathSync(file);
  const wal = `${source}-wal`;
  const dir =
    exclusive || existsSync(wal) || existsSync(`${source}-shm`)
      ? mkdtempSync(join(dirname(source), ".record-check-"))
      : undefined;
  try {
    const path = dir ? join(dir, "records.sqlite") : source;
    if (dir) {
      // Closing a raw descriptor for the main inode releases this process's
      // SQLite locks. A read-only link lets SQLite manage every descriptor
      // while keeping the WAL and its shared index in the private directory.
      if (exclusive) linkSync(source, path);
      else copyFileSync(source, path, constants.COPYFILE_FICLONE);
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
    if (version > latest && options.adoptV1)
      throw new Error(`the ${name} file was written by newer code (version ${version})`);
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
  preflight(file, readBigInts, gate, options.exclusive);

  const db = new DatabaseSync(file, { readBigInts });
  const tx = <T>(body: () => T) => transaction(db, body);
  try {
    // An exclusive WAL owner must select locking_mode before SQLite first reads the WAL.
    if (options.exclusive) {
      db.exec("PRAGMA locking_mode = EXCLUSIVE");
      db.exec(options.pragmas);
    }
    // Recheck on the writer in case the file changed between connections.
    const initial = gate(db);
    // Switching journal modes can change data_version.
    if (!options.exclusive) db.exec(options.pragmas);
    const { before, version, fresh, id } = initial.before === dataVersion(db) ? initial : gate(db);
    const start = <T>(body: () => T) => transaction(db, body, options.exclusive);
    const apply = (step: Migration, to: number) => {
      start(() => {
        // Only commits on other connections change data_version.
        if (before !== dataVersion(db)) throw new Error(`The ${name} file changed during migration`);
        step(db, network);
        db.exec(`PRAGMA user_version = ${to}`);
        checkNetwork(db, to);
      });
    };

    if (fresh) {
      apply((db, network) => {
        migrations[0](db, network);
        if (options.adoptV1) stamp(db, network);
      }, latest);
    } else {
      // VACUUM INTO needs autocommit. EXCLUSIVE mode retains the lock after COMMIT.
      if (options.exclusive)
        start(() => {
          if (before !== dataVersion(db)) throw new Error(`The ${name} file changed during migration`);
        });
      const adoption = options.adoptV1;
      if (adoption && version === 1) {
        const complete = adoption.complete(db);
        if (!complete || !id) {
          // Another build can accept payments between attempts without changing user_version.
          backup(db, options, version);
          start(() => {
            if (!complete) {
              adoption.prepare(db, network);
              if (!adoption.complete(db)) throw new Error(`Incomplete ${name} schema after adoption`);
            }
            if (!id) stamp(db, network);
          });
        }
      }
      const completion = options.completeVersion;
      for (let from = version; from <= latest; from++) {
        if (from === completion?.version) {
          const complete = completion.step(db);
          if (complete) {
            backup(db, options, from);
            apply(complete, from);
          }
        }
        if (from === latest) break;
        const step = from === 0 ? options.adopt : migrations[from];
        if (!step) throw new Error(`The ${name} file has no migration from schema ${from}`);
        backup(db, options, from, step === stamp || from + 1 === completion?.version);
        apply(step, from + 1);
      }
    }
    return { db, tx };
  } catch (error) {
    db.close();
    throw error;
  }
}
