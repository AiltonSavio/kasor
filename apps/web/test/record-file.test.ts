import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gunzipSync } from "node:zlib";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type Migration, openRecordFile } from "@/server/recordFile";
import { openReferralStore } from "@/server/referrals/store";

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync("record-");
  file = join(dir, "records.sqlite");
});
afterEach(() => {
  rmSync(dir, { recursive: true });
});

const schema: Migration = (db, network) => {
  db.exec("CREATE TABLE entries(network TEXT, value INTEGER)");
  db.prepare("INSERT INTO entries VALUES (?, 1)").run(network);
};
const increment: Migration = (db) => db.exec("UPDATE entries SET value = value + 1");

function open(...steps: Migration[]) {
  return openRecordFile({
    file,
    name: "entries",
    network: "devnet",
    pragmas: "PRAGMA locking_mode = EXCLUSIVE; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;",
    migrations: [schema, ...steps],
    otherNetwork: (db, network) =>
      db.prepare("SELECT network FROM entries WHERE network <> ? LIMIT 1").get(network)?.network,
  });
}

function snapshot(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return [db.prepare("PRAGMA user_version").get()?.user_version, db.prepare("SELECT * FROM entries").all()];
  } finally {
    db.close();
  }
}

test("a fresh file uses the store's settings and nested writes roll back together", () => {
  const { db, tx } = open();
  try {
    expect(db.prepare("PRAGMA locking_mode").get()?.locking_mode).toBe("exclusive");
    expect(db.prepare("PRAGMA synchronous").get()?.synchronous).toBe(2);
    expect(db.prepare("PRAGMA journal_mode").get()?.journal_mode).toBe("wal");
    expect(() =>
      tx(() => {
        tx(() => db.exec("DELETE FROM entries"));
        throw new Error("cancel");
      }),
    ).toThrow("cancel");
  } finally {
    db.close();
  }
  expect(snapshot(file)).toEqual([1, [{ network: "devnet", value: 1 }]]);
  expect(existsSync(`${file}.v0.bak`)).toBe(false);
});

test("each step snapshots the last committed version, including writes in the WAL", () => {
  open().db.close();
  open(increment, increment).db.close();
  for (const version of [1, 2, 3]) {
    expect(snapshot(version === 3 ? file : `${file}.v${version}.bak`)).toEqual([
      version,
      [{ network: "devnet", value: version }],
    ]);
  }
});

test("a failed step preserves the earlier step and rolls back both schema and data", () => {
  open().db.close();
  expect(() =>
    open(increment, (db) => {
      db.exec("ALTER TABLE entries ADD COLUMN extra TEXT; DELETE FROM entries");
      throw new Error("bad step");
    }),
  ).toThrow("bad step");
  expect(snapshot(file)).toEqual([2, [{ network: "devnet", value: 2 }]]);
  expect(snapshot(`${file}.v2.bak`)).toEqual(snapshot(file));
});

test("a newer file is refused by name", () => {
  open(increment).db.close();
  expect(() => open()).toThrow("The entries file has schema 2; this build reads 1");
});

test("a foreign row refuses the file before any migration", () => {
  const { db } = open();
  db.exec("INSERT INTO entries VALUES ('mainnet', 2)");
  db.close();
  expect(() => open(increment)).toThrow("The entries file holds mainnet rows; this server is devnet");
  expect(existsSync(`${file}.v1.bak`)).toBe(false);
});

test("the version 1 referral file keeps its bytes, network check and report", async () => {
  const bytes = gunzipSync(readFileSync("test/fixtures/referrals-v1.sqlite.gz"));
  writeFileSync(file, bytes);
  expect(() => openReferralStore({ file, network: "mainnet" })).toThrow(
    "The referral file holds devnet rows; this server is mainnet",
  );
  const argv = process.argv;
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    vi.stubEnv("REFERRAL_DB_FILE", file);
    vi.stubEnv("NEXT_PUBLIC_NETWORK", "devnet");
    process.argv = ["node", "report", "--to", "2027-01-01"];
    await import("../scripts/referrals-report");
    expect(log.mock.calls.flat()).toEqual([
      "devnet: 2 credited, 0 pending, 0 dropped.",
      "Completed from 1970-01-01T00:00:00.000Z to 2027-01-01T00:00:00.000Z:",
      "  cards: 1 rips, 25 USDC paid for packs; 1 borrows, 10 USDC borrowed, 0.1 USDC in borrow fees (assessed)",
    ]);
  } finally {
    log.mockRestore();
    vi.unstubAllEnvs();
    process.argv = argv;
  }
  expect(readFileSync(file).equals(bytes)).toBe(true);
});

test("an unversioned file needs explicit adoption and a snapshot before the first stamp", () => {
  const original = new DatabaseSync(file);
  original.exec("CREATE TABLE entries(value INTEGER); INSERT INTO entries VALUES (42)");
  original.close();
  expect(() => open()).toThrow("The entries file has an unknown schema");
  const { db } = openRecordFile({
    file,
    name: "entries",
    network: "devnet",
    pragmas: "PRAGMA busy_timeout = 5000;",
    migrations: [schema],
    adopt(db, network) {
      db.exec("ALTER TABLE entries ADD COLUMN network TEXT");
      db.prepare("UPDATE entries SET network = ?").run(network);
    },
    otherNetwork: (db, network, version) =>
      version === 0
        ? undefined
        : db.prepare("SELECT network FROM entries WHERE network <> ? LIMIT 1").get(network)?.network,
  });
  db.close();
  expect(snapshot(`${file}.v0.bak`)).toEqual([0, [{ value: 42 }]]);
  expect(snapshot(file)).toEqual([1, [{ value: 42, network: "devnet" }]]);
});

test("a snapshot that cannot be published stops the migration", () => {
  open().db.close();
  mkdirSync(`${file}.v1.bak`);
  expect(() => open(increment)).toThrow(/rename/);
  expect(snapshot(file)).toEqual([1, [{ network: "devnet", value: 1 }]]);
});
