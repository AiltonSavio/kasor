import { spawnSync } from "node:child_process";
import { fstatSync, fsyncSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { purchaseFile } from "@/server/purchases/file";
import { openPurchaseStore } from "@/server/purchases/store";
import { openRecordFile } from "@/server/recordFile";
import {
  beforeAlerts,
  openPurchaseStore as openPrevious,
  purchaseReaderV1,
} from "./helpers/purchaseReaderV1";
import { backup, backups } from "./helpers/recordBackups";

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync("purchase-record-");
  file = join(dir, "p.sqlite");
});
afterEach(() => rmSync(dir, { recursive: true }));

function access<T>(path: string, fn: (db: DatabaseSync) => T) {
  const db = new DatabaseSync(path);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}
const open = (network: "devnet" | "mainnet" = "devnet") => openPurchaseStore({ file, network });
const stampOf = (path: string) =>
  access(path, (db) => db.prepare("PRAGMA application_id").get()?.application_id);
/** Opening a version 1 file backs it up twice: as it was, then stamped, before schema 2 adds its column. */
function unstamped(copies: string[]) {
  expect(copies.map(stampOf).sort()).toEqual([0, 0x4b415344]);
  return copies.find((path) => stampOf(path) === 0) as string;
}
/** The build that adopted version 1 files, before schema 2. */
const openV1 = () =>
  openRecordFile({
    ...purchaseFile,
    file,
    network: "devnet",
    migrations: [purchaseFile.migrations[0]],
  }).db.close();
const edit = (sql: string) => access(file, (db) => db.exec(sql));
const paid = `INSERT INTO purchases(id,network,wallet,created_at,updated_at,hold,payment,signature,memo,signed_tx,cause,seen)
VALUES ('ana','devnet','Ana',1,1,'void','paid','sig','memo','bytes','adopted','finalized')`;

function refused(reason: RegExp, network: "devnet" | "mainnet" = "devnet") {
  const files = readdirSync(dir);
  const before = files.map((name) => readFileSync(join(dir, name)));
  expect(() => open(network).close()).toThrow(reason);
  expect(readdirSync(dir)).toEqual(files);
  for (const [i, name] of files.entries())
    expect(readFileSync(join(dir, name)).equals(before[i]), name).toBe(true);
}

test("a changed trigger is refused before opening the purchase file for writing", () => {
  purchaseReaderV1(file);
  edit("DROP TRIGGER signed_bytes_are_fixed");
  refused(/purchase file.*schema/);
});

test("a valid stamp cannot override a foreign payment", () => {
  open().close();
  edit(paid.replace("'devnet'", "'mainnet'"));
  refused(/holds mainnet/);
});

test.each([
  "PRAGMA application_id=123",
  "PRAGMA user_version=3",
  "ALTER TABLE funded_by ADD COLUMN extra TEXT",
  "DROP INDEX by_wallet",
])("a foreign file stays untouched in DELETE mode (%s)", (sql) => {
  purchaseReaderV1(file);
  edit(`PRAGMA journal_mode=DELETE;${sql}`);
  refused(/purchase file.*(stamp|newer|schema)/);
});

test("the server refuses mixed purchases on either network before writing", () => {
  purchaseReaderV1(file);
  edit(`${paid}; INSERT INTO purchases(id,network,wallet,created_at,updated_at,hold,cause)
  VALUES ('ben','mainnet','Ben',1,1,'reserving','reserve')`);
  refused(/both devnet and mainnet/);
  refused(/both devnet and mainnet/, "mainnet");
});

test("a second process cannot open the store until its owner closes", () => {
  purchaseReaderV1(file);
  const attempt = () =>
    spawnSync(
      process.execPath,
      [
        "-e",
        `require("tsx/cjs");
    const {openPurchaseStore}=require("./src/server/purchases/store.ts");
    try {openPurchaseStore({file:process.argv[1],network:"devnet"}).close(); require("node:fs").writeSync(1,"opened")}
    catch(e){require("node:fs").writeSync(1,String(e))}
  `,
        file,
      ],
      { encoding: "utf8" },
    );
  const owner = open();
  try {
    expect(() => open().close()).toThrow(/database is locked/);
    const child = attempt();
    expect(child.status, child.stderr).toBe(0);
    expect(child.stdout.trim(), child.stderr).toBe("Error: database is locked");
  } finally {
    owner.close();
  }
  expect(attempt().stdout.trim()).toBe("opened");
});

function shape(path: string) {
  return access(path, (db) =>
    db
      .prepare("SELECT type,name,sql FROM sqlite_master ORDER BY type,name")
      .all()
      .map((row) => ({
        name: row.name,
        type: row.type,
        sql: row.sql,
        details:
          row.type === "table"
            ? db.prepare(`PRAGMA table_xinfo("${row.name}")`).all()
            : row.type === "index"
              ? db.prepare(`PRAGMA index_xinfo("${row.name}")`).all()
              : undefined,
      })),
  );
}

// Each revision introduced a distinct v1 catalog. The first could also be reopened at every later revision.
const revisions = ["c39b22e9", "549391be", "b4e05795", "8e558ce0", "fa7429d5", "bd461827", "60a8e3c7"];
function fixture(revision: string) {
  const step = revisions.indexOf(revision);
  if (step < 4) edit(beforeAlerts);
  else purchaseReaderV1(file);
  if (step >= 4 && step < 6) edit("DROP INDEX delivered_cards");
  if (step === 4) edit("DROP TABLE funded_by");
  if (step >= 5) edit("INSERT INTO funded_by VALUES ('ana','card','42',1)");
  if (step < 3)
    edit(`DROP TRIGGER expired_needs_proof;
    CREATE TRIGGER expired_needs_proof BEFORE UPDATE ON purchases
    WHEN NEW.payment = 'expired' AND (NEW.proof_kind IS NULL OR NEW.proof_last_slot IS NULL OR NEW.proof_last_hash IS NULL
      OR NEW.proof_rpc IS NULL)
    BEGIN SELECT RAISE(ABORT, 'expired needs a proof'); END;`);
  if (step < 2)
    edit(
      "DROP TRIGGER rows_start_unsigned_or_adopted; DROP TRIGGER signed_bytes_are_fixed; DROP TRIGGER lock_released_only_when_finished",
    );
  if (step === 0)
    edit(
      "CREATE TABLE issued_sales (message_hash TEXT PRIMARY KEY, wallet TEXT NOT NULL, card TEXT NOT NULL, issued_at INTEGER NOT NULL); INSERT INTO issued_sales VALUES ('m','Ana','c',1)",
    );
  edit(paid);
}

test.each(revisions)("v1 from %s keeps the payment and reaches the fresh catalog", (revision) => {
  fixture(revision);
  const original = shape(file);
  const store = open();
  try {
    expect(store.get("ana")).toMatchObject({ payment: "paid", signedTx: "bytes", seen: "finalized" });
    expect(store.events("ana")).toHaveLength(1);
  } finally {
    store.close();
  }
  const fresh = join(dir, "fresh");
  openPurchaseStore({ file: fresh, network: "devnet" }).close();
  const actual = shape(file);
  if (revision === revisions[0]) {
    expect(access(file, (db) => db.prepare("SELECT * FROM issued_sales").all())).toEqual([
      { message_hash: "m", wallet: "Ana", card: "c", issued_at: 1 },
    ]);
  }
  const sales = (row: { name: unknown }) => String(row.name).includes("issued_sales");
  expect(actual.filter(sales)).toEqual(original.filter(sales));
  expect(actual.filter((row) => !sales(row))).toEqual(shape(fresh));
  expect(access(file, (db) => db.prepare("PRAGMA user_version").get()?.user_version)).toBe(3);
  expect(access(file, (db) => db.prepare("SELECT loan_number FROM funded_by").all())).toEqual(
    revisions.indexOf(revision) >= 5 ? [{ loan_number: "42" }] : [],
  );
  const copies = backups(file, 1);
  const copy = unstamped(copies);
  expect(shape(copy)).toEqual(original);
  open().close();
  expect(backups(file, 1)).toEqual(copies);
});

function interrupted(sql: string) {
  purchaseReaderV1(file);
  const child = spawnSync(process.execPath, [
    "-e",
    `
    const db=new (require("node:sqlite").DatabaseSync)(process.argv[1]);
    db.exec("PRAGMA wal_autocheckpoint=0;"+process.argv[2]);
    process.kill(process.pid,"SIGKILL")
  `,
    file,
    sql,
  ]);
  expect(child.signal, child.stderr.toString()).toBe("SIGKILL");
  expect(readFileSync(`${file}-wal`).length).toBeGreaterThan(32);
}
test.each(["payment_moves", "purchases_never_deleted"])(
  "a missing %s is named without changing the interrupted WAL or index",
  (trigger) => {
    interrupted(`DROP TRIGGER ${trigger}`);
    expect(readFileSync(`${file}-shm`).length).toBeGreaterThan(0);
    refused(new RegExp(`purchase file.*${trigger}`));
  },
);
test("an interrupted WAL is part of the network check and stays byte-identical on refusal", () => {
  interrupted(paid);
  refused(/devnet/, "mainnet");
  open().close();
  expect(
    access(unstamped(backups(file, 1)), (db) => db.prepare("SELECT signed_tx FROM purchases").get()),
  ).toEqual({
    signed_tx: "bytes",
  });
});

test("the previous store accepts and finalizes a payment on a stamped version 1 file", () => {
  purchaseReaderV1(file);
  openV1();
  const first = backup(file, 1);
  const bytes = readFileSync(first);
  expect(() =>
    openRecordFile({ ...purchaseFile, file, network: "mainnet", migrations: [purchaseFile.migrations[0]] }),
  ).toThrow(/devnet/);
  const header = () => access(file, (db) => db.prepare("PRAGMA application_id").get()?.application_id);
  expect(header()).toBe(0x4b415344);
  const before = shape(file);
  const previous = openPrevious({ file, network: "devnet" });
  let id: string;
  try {
    const reservation = previous.reserve({
      wallet: "Ana",
      holderHash: "phone",
      attempt: "one",
      packType: "onepiece_50",
      price: 50_000_000,
      now: 1,
    });
    if (reservation.kind !== "created") throw new Error(reservation.kind);
    id = reservation.purchase.id;
    expect(
      previous.issue(
        id,
        {
          memo: "memo",
          signature: "sig",
          messageHash: "hash",
          blockhash: "block",
          hintSlot: 10,
          unsignedTx: "unsigned",
          amount: 50_000_000,
          mint: "USDC",
          destination: "treasury",
        },
        2,
      )?.hold,
    ).toBe("live");
    expect(previous.accept("hash", "signed", true, 3).kind).toBe("accepted");
    expect(
      previous.observe(id, { seen: "finalized", err: false, contextSlot: 20, slot: 18 }, 4)?.payment,
    ).toBe("paid");
  } finally {
    previous.close();
  }
  expect(header()).toBe(0x4b415344);
  expect(shape(file)).toEqual(before);
  const current = open();
  try {
    expect(current.get(id)).toMatchObject({
      payment: "paid",
      seen: "finalized",
      paidSlot: 18,
      signedTx: "signed",
      signature: "sig",
      locksWallet: true,
    });
    expect(current.events(id).map((event) => event.cause)).toEqual([
      "reserve",
      "issue",
      "accept",
      "chain-paid",
    ]);
  } finally {
    current.close();
  }
  expect(backups(file, 1)).toHaveLength(2);
  expect(backups(file, 1)).toContain(first);
  expect(readFileSync(first).equals(bytes)).toBe(true);
  expect(() => openPrevious({ file, network: "devnet" })).toThrow(/newer/);
});

test.each(["before", "after"])("failure %s writing the stamp rolls back schema preparation too", (point) => {
  edit(`PRAGMA journal_mode=WAL; ${beforeAlerts}${paid}`);
  const bytes = readFileSync(file);
  const original = DatabaseSync.prototype.exec;
  const exec = vi.spyOn(DatabaseSync.prototype, "exec").mockImplementation(function (
    this: DatabaseSync,
    sql: string,
  ) {
    if (!sql.startsWith("PRAGMA application_id =")) return original.call(this, sql);
    expect(this.prepare("SELECT count(*) AS n FROM funded_by").get()?.n).toBe(0);
    if (point === "after") original.call(this, sql);
    throw new Error("interrupted stamp");
  });
  try {
    expect(() => open().close()).toThrow("interrupted stamp");
  } finally {
    exec.mockRestore();
  }
  const first = backup(file, 1);
  const snapshot = readFileSync(first);
  expect(readFileSync(file).equals(bytes)).toBe(true);
  const restarted = open();
  try {
    expect(restarted.get("ana")?.signedTx).toBe("bytes");
  } finally {
    restarted.close();
  }
  expect(readFileSync(first).equals(snapshot)).toBe(true);
  // The retried adoption's copy, and the stamped file's before schema 2.
  expect(backups(file, 1)).toHaveLength(3);
  refused(/devnet/, "mainnet");
});

test.each(["file", "directory"])("a failed %s sync stops adoption", (failure) => {
  purchaseReaderV1(file);
  const bytes = readFileSync(file);
  expect(() =>
    openRecordFile({
      ...purchaseFile,
      file,
      network: "devnet",
      syncBackup(fd: number) {
        if ((fstatSync(fd).isDirectory() ? "directory" : "file") === failure) throw new Error("sync failed");
        fsyncSync(fd);
      },
    }).db.close(),
  ).toThrow("sync failed");
  expect(readFileSync(file).equals(bytes)).toBe(true);
  expect(backups(file, 1)).toHaveLength(failure === "file" ? 0 : 1);
  expect(readdirSync(dir).some((name) => name.endsWith(".partial"))).toBe(false);
});

test("the snapshot is synced before publication and its directory before adoption and migration", () => {
  purchaseReaderV1(file);
  const order: string[] = [];
  const original = DatabaseSync.prototype.exec;
  const exec = vi.spyOn(DatabaseSync.prototype, "exec").mockImplementation(function (
    this: DatabaseSync,
    sql: string,
  ) {
    if (sql === `PRAGMA application_id = ${0x4b415344}`) order.push("stamp");
    return original.call(this, sql);
  });
  try {
    const { db } = openRecordFile({
      ...purchaseFile,
      file,
      network: "devnet",
      syncBackup(fd: number) {
        const stat = fstatSync(fd);
        const directory = stat.isDirectory();
        const partial = readdirSync(dir).find((name) => name.endsWith(".bak.partial"));
        if (!partial) throw new Error("missing partial snapshot");
        expect(stat.ino).toBe(statSync(directory ? dir : join(dir, partial)).ino);
        order.push(`${directory ? "directory" : "file"}: ${backups(file, 1).length} published`);
        fsyncSync(fd);
      },
      migrations: [
        purchaseFile.migrations[0],
        (db) => {
          order.push("migration");
          purchaseFile.migrations[1](db);
        },
      ],
    });
    db.close();
  } finally {
    exec.mockRestore();
  }
  expect(order).toEqual([
    "file: 0 published",
    "directory: 1 published",
    "stamp",
    "file: 1 published",
    "directory: 2 published",
    "migration",
  ]);
});

test("a future purchase migration backs up the live record before adding a column", () => {
  purchaseReaderV1(file);
  edit(paid);
  open().close();
  const old = backups(file, 1);
  const { db } = openRecordFile({
    ...purchaseFile,
    file,
    network: "devnet",
    migrations: [
      ...purchaseFile.migrations,
      (db) => db.exec("ALTER TABLE purchases ADD COLUMN test_only TEXT"),
    ],
  });
  try {
    expect(db.prepare("PRAGMA locking_mode").get()?.locking_mode).toBe("exclusive");
    expect(db.prepare("PRAGMA journal_mode").get()?.journal_mode).toBe("wal");
    expect(db.prepare("PRAGMA synchronous").get()?.synchronous).toBe(2);
    expect(db.prepare("SELECT signed_tx,test_only FROM purchases").get()).toEqual({
      signed_tx: "bytes",
      test_only: null,
    });
  } finally {
    db.close();
  }
  expect(backups(file, 1)).toEqual(old);
  const snapshots = backups(file, 2);
  expect(snapshots).toHaveLength(1);
  access(snapshots[0], (copy) => {
    expect(copy.prepare("PRAGMA user_version").get()?.user_version).toBe(2);
    expect(copy.prepare("SELECT signed_tx FROM purchases").get()?.signed_tx).toBe("bytes");
    expect(() => copy.prepare("SELECT test_only FROM purchases")).toThrow(/no such column/);
  });
});

test("the owner selects exclusive locking before WAL, full sync and the version read, then locks before backup and stamping", () => {
  purchaseReaderV1(file);
  const exec = vi.spyOn(DatabaseSync.prototype, "exec");
  const prepare = vi.spyOn(DatabaseSync.prototype, "prepare");
  try {
    open().close();
    const statements = exec.mock.calls.map(([sql]) => sql);
    const lock = statements.indexOf("PRAGMA locking_mode = EXCLUSIVE");
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(statements[lock + 1]).toBe("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;");
    const owner: unknown = exec.mock.instances[lock];
    const reads = prepare.mock.calls.flatMap(([sql], i) =>
      prepare.mock.instances[i] === owner ? [{ sql, order: prepare.mock.invocationCallOrder[i] }] : [],
    );
    const version = reads.find((r) => r.sql === "PRAGMA user_version");
    const vacuum = reads.find((r) => r.sql === "VACUUM INTO ?");
    const begin = exec.mock.invocationCallOrder[statements.indexOf("BEGIN EXCLUSIVE")];
    expect(version?.order).toBeGreaterThan(exec.mock.invocationCallOrder[lock + 1]);
    expect(version?.order).toBeLessThan(begin);
    expect(vacuum?.order).toBeGreaterThan(begin);
    const write = statements.findIndex((sql) => sql.startsWith("PRAGMA application_id ="));
    expect(vacuum?.order).toBeLessThan(exec.mock.invocationCallOrder[write]);
    expect(statements.slice(write - 1, write + 2)).toEqual([
      "BEGIN EXCLUSIVE",
      `PRAGMA application_id = ${0x4b415344}`,
      "COMMIT",
    ]);
  } finally {
    exec.mockRestore();
    prepare.mockRestore();
  }
});

test("a migration after purchase adoption backs up the stamped version one file", () => {
  purchaseReaderV1(file);
  edit(paid);
  openRecordFile({
    ...purchaseFile,
    file,
    network: "devnet",
    migrations: [...purchaseFile.migrations, (db) => db.exec("CREATE TABLE notes(note TEXT)")],
  }).db.close();
  const headers = backups(file, 1).map((path) =>
    access(path, (db) => db.prepare("PRAGMA application_id").get()?.application_id),
  );
  expect(headers.sort()).toEqual([0, 0x4b415344]);
});

test("rolls back to the version 1 build by dropping the open refusal by hand", () => {
  purchaseReaderV1(file);
  edit(paid);
  open().close();
  edit("BEGIN EXCLUSIVE; ALTER TABLE purchases DROP COLUMN open_refusal; PRAGMA user_version = 1; COMMIT;");
  const previous = openPrevious({ file, network: "devnet" });
  try {
    expect(previous.get("ana")).toMatchObject({ payment: "paid", signedTx: "bytes" });
  } finally {
    previous.close();
  }
  const current = open();
  try {
    expect(current.get("ana")).toMatchObject({ payment: "paid", openRefusal: null });
  } finally {
    current.close();
  }
});

/** A version 2 file: the build before a composed payment could take the issued transaction's place. */
function versionTwo() {
  purchaseReaderV1(file);
  openRecordFile({
    ...purchaseFile,
    file,
    network: "devnet",
    migrations: purchaseFile.migrations.slice(0, 2) as never,
  }).db.close();
  expect(access(file, (db) => db.prepare("PRAGMA user_version").get()?.user_version)).toBe(2);
}
const issuedRow = `INSERT INTO purchases(id,network,wallet,created_at,updated_at,hold,payment,cause)
VALUES ('ben','devnet','Ben',1,1,'reserving','unsigned','reserve');
UPDATE purchases SET version = version + 1, hold = 'live', handed_at = 2, memo = 'cc-ben', signature = 'issued-sig',
  message_hash = 'issued-hash', blockhash = 'issued-blockhash', hint_slot = 10, unsigned_tx = 'issued-bytes', amount = 25,
  mint = 'usdc', destination = 'treasury' WHERE id = 'ben'`;
const acceptAs = (changes: string) =>
  `UPDATE purchases SET version = version + 1, payment = 'accepted', hold = 'used', signed_tx = 'signed', accepted_at = 3,
  holds_lock = 1${changes} WHERE id = 'ben'`;
const COMPOSED =
  ", signature = 'player-sig', message_hash = 'composed-hash', blockhash = 'composed-blockhash', hint_slot = 20";

test("a version 2 file is copied, then lets a composed payment take the issued transaction's place as it is accepted", () => {
  versionTwo();
  edit(paid);
  edit(issuedRow);
  expect(() => edit(acceptAs(COMPOSED))).toThrow(/the issued transaction is fixed/);

  const store = open();
  try {
    expect(store.get("ana")).toMatchObject({ payment: "paid", signedTx: "bytes" });
    expect(store.get("ben")).toMatchObject({ payment: "unsigned", signature: "issued-sig" });
  } finally {
    store.close();
  }
  expect(access(file, (db) => db.prepare("PRAGMA user_version").get()?.user_version)).toBe(3);
  expect(backups(file, 2)).toHaveLength(1);
  const fresh = join(dir, "fresh");
  openPurchaseStore({ file: fresh, network: "devnet" }).close();
  expect(shape(file)).toEqual(shape(fresh));

  edit(acceptAs(COMPOSED));
  expect(
    access(file, (db) =>
      db.prepare("SELECT signature, message_hash, unsigned_tx FROM purchases WHERE id='ben'").get(),
    ),
  ).toEqual({ signature: "player-sig", message_hash: "composed-hash", unsigned_tx: "issued-bytes" });
});

test.each([
  ["the Pack's memo", ", memo = 'cc-other'"],
  ["the amount", ", amount = 1"],
  ["the destination", ", destination = 'elsewhere'"],
  ["the issued bytes", ", unsigned_tx = 'other-bytes'"],
  ["its signature without a slot for the blockhash", ", hint_slot = NULL"],
])("at version 3 the write that accepts a composed payment cannot change %s", (_what, changes) => {
  open().close();
  edit(issuedRow);
  expect(() => edit(acceptAs(COMPOSED + changes))).toThrow(/the issued transaction is fixed/);
});

test("at version 3 a payment's signature cannot change before or after the write that accepts it", () => {
  open().close();
  edit(issuedRow);
  const change = "UPDATE purchases SET version = version + 1, signature = 'another' WHERE id = 'ben'";
  expect(() => edit(change)).toThrow(/the issued transaction is fixed/);
  edit(acceptAs(COMPOSED));
  expect(() => edit(change)).toThrow(/the issued transaction is fixed/);
});

test("rolls back to the version 2 build by restoring its guard by hand, keeping a composed payment", () => {
  open().close();
  edit(issuedRow);
  edit(acceptAs(COMPOSED));
  edit(`BEGIN EXCLUSIVE; DROP TRIGGER issued_is_fixed;
CREATE TRIGGER issued_is_fixed BEFORE UPDATE ON purchases
WHEN OLD.memo IS NOT NULL AND (NEW.memo IS NOT OLD.memo OR NEW.signature IS NOT OLD.signature
  OR NEW.message_hash IS NOT OLD.message_hash OR NEW.blockhash IS NOT OLD.blockhash OR NEW.hint_slot IS NOT OLD.hint_slot
  OR NEW.unsigned_tx IS NOT OLD.unsigned_tx OR NEW.amount IS NOT OLD.amount OR NEW.mint IS NOT OLD.mint
  OR NEW.destination IS NOT OLD.destination OR NEW.handed_at IS NOT OLD.handed_at)
BEGIN SELECT RAISE(ABORT, 'the issued transaction is fixed'); END;
PRAGMA user_version = 2; COMMIT;`);
  const previous = openRecordFile({
    ...purchaseFile,
    file,
    network: "devnet",
    migrations: purchaseFile.migrations.slice(0, 2) as never,
  });
  try {
    expect(previous.db.prepare("SELECT signature, payment FROM purchases WHERE id='ben'").get()).toEqual({
      signature: "player-sig",
      payment: "accepted",
    });
  } finally {
    previous.db.close();
  }
});
