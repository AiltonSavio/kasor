import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Network } from "@/lib/config";
import { openCheckoutStore } from "@/server/checkout/store";
import { openCommunity } from "@/server/tokenPack/community";
import { lastReaderBeforeStamp, loadMainCheckout } from "./helpers/lastReaderBeforeStamp";
import { backup, backups, loadFixture } from "./helpers/recordBackups";

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync("record-");
  file = join(dir, "records.sqlite");
});
afterEach(() => rmSync(dir, { recursive: true }));

function load(name: string) {
  if (name === "checkout-v6") return loadMainCheckout(file);
  loadFixture(file, name);
}
function inspect<T>(path: string, read: (db: DatabaseSync) => T) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return read(db);
  } finally {
    db.close();
  }
}
function version(path: string) {
  return inspect(path, (db) => db.prepare("PRAGMA user_version").get()?.user_version);
}
function rows(path: string, table: string) {
  return inspect(path, (db) => db.prepare(`SELECT * FROM ${table} ORDER BY 1,2`).all());
}
function checkout(network: Network) {
  openCheckoutStore({ file, network }).close();
}
function pages(network: Network) {
  const store = openCheckoutStore({ file: ":memory:", network });
  try {
    return openCommunity({
      file,
      network,
      store,
      origins: ["https://kasor.test"],
      now: Date.now,
      delivered: () => undefined,
      earnedBy: async () => 0n,
    });
  } finally {
    store.close();
  }
}

// Files written by cc69b1e9, 8369b164, 98863489, f1d44cb0 and 6087c35d.
test.each(["1", "2", "3", "4", "5", "5-from-v3"])(
  "checkout v%s preserves every field and snapshots each step",
  (fixture) => {
    const from = Number(fixture[0]);
    load(`checkout-v${fixture}`);
    expect(version(file)).toBe(from);
    const before = rows(file, "sessions");
    expect(before).toHaveLength(from === 1 ? 1 : from === 2 ? 6 : 2);
    const bindings = from >= 3 ? rows(file, "session_purchases") : [];
    const signatures = from >= 3 ? rows(file, "chain_signatures") : [];
    const store = openCheckoutStore({ file, network: "devnet" });
    try {
      if (from >= 3) {
        expect(store.get("d".repeat(32))).toMatchObject({
          secretHash: "hash",
          issuedSwap: { messageHash: "m1", inAmount: 42n, minOut: 41000n, validUntil: 100n },
          pendingSwap: { signature: "pending", bytes: "AA==" },
        });
        expect(store.ownerFees()).toHaveLength(fixture === "5" ? 1 : 0);
      }
    } finally {
      store.close();
    }
    expect(version(file)).toBe(8);
    expect(rows(file, "sessions")).toMatchObject(before);
    if (from <= 2) {
      expect(rows(file, "sessions")).toEqual(
        before.map((row) => ({
          deposit_token: null,
          pack_fee_bps: null,
          swap_signature: null,
          swap_mint: null,
          swap_amount: null,
          swap_decimals: null,
          ...row,
          kind: "app",
          source: "app",
          wallet: null,
          page_id: null,
          page_revision: null,
          revision: 0,
          sale_slot: null,
          pending_sale_valid_until: null,
          swap_issued: null,
          pending_swap: null,
          pending_swap_valid_until: null,
          pending_swap_bytes: null,
          swap_unverified: null,
          secret_hash: null,
          look: null,
          usdc_kept_at: null,
          fee_owner: null,
        })),
      );
      expect(rows(file, "session_purchases")).toEqual(
        before
          .filter((row) => row.purchase_id !== null)
          .map((row) => ({
            session: row.id,
            purchase_id: row.purchase_id,
            bound_at: row.updated_at,
            pack_fee_bps: null,
            fee_owner: null,
          })),
      );
      expect(rows(file, "chain_signatures")).toEqual(
        from === 1
          ? []
          : [
              { signature: `${"5".repeat(87)}1`, session: "c".repeat(32), role: "sale" },
              { signature: `${"7".repeat(87)}3`, session: "c".repeat(32), role: "swap" },
            ],
      );
    } else {
      expect(rows(file, "session_purchases")).toMatchObject(bindings);
      expect(rows(file, "chain_signatures")).toEqual(signatures);
    }
    for (let v = from; v <= 7; v++) {
      const copy = backup(file, v);
      // The copy before the payout tables is the stamped version 7.
      expect(stamp(copy)).toBe(v === 7 ? 1262572356 : 0);
      expect(version(copy)).toBe(v);
      expect(rows(copy, "sessions")).toMatchObject(before);
    }
    const fresh = join(dir, "fresh");
    openCheckoutStore({ file: fresh, network: "devnet" }).close();
    expect(version(fresh)).toBe(8);
    expect(stamp(fresh)).toBe(1262572356);
    expect(stamp(file)).toBe(stamp(fresh));
    expect(shape(file)).toEqual(shape(fresh));
    const copies = () => readdirSync(dir).filter((name) => name.endsWith(".bak"));
    const files = copies();
    expect(files).toHaveLength(8 - from);
    const migrated = readFileSync(file);
    checkout("devnet");
    expect(readFileSync(file).equals(migrated)).toBe(true);
    expect(copies()).toEqual(files);
    refused(() => checkout("mainnet"), /checkout file holds devnet/);
  },
);

test("creator pages from 6087c35d keep drafts, owners, publications and visits", async () => {
  load("creator-pages-v0");
  const before = rows(file, "pages");
  expect(before.map((row) => row.owner)).toEqual(["Ben", "Carla"]);
  expect(pages("devnet").published("frog")).toBeDefined();
  expect(version(file)).toBe(2);
  expect(rows(file, "delegations")).toEqual([]);
  expect(version(backup(file, 0))).toBe(0);
  expect(version(backup(file, 1))).toBe(1);
  for (const path of [file, backup(file, 0)]) {
    expect(rows(path, "pages")).toEqual(before);
    expect(rows(path, "visits")).toEqual([{ page: "frog", day: "2026-12-15", source: "page", n: 42 }]);
  }
  pages("devnet");
  refused(() => pages("mainnet"), /creator page file holds devnet/);
});

test.each([
  "ALTER TABLE pages ADD COLUMN other TEXT",
  "DROP TABLE visits",
  "CREATE TABLE other(id TEXT)",
  "DROP INDEX by_owner",
])("a mismatched creator page file stays untouched (%s)", (sql) => {
  load("creator-pages-v0");
  const db = new DatabaseSync(file);
  db.exec(sql);
  db.close();
  const original = readFileSync(file);
  expect(() => pages("devnet")).toThrow(/creator page file.*schema/);
  expect(readFileSync(file).equals(original)).toBe(true);
});

// `stamped` is the version the stamp step reaches; each file has one more step after it.
for (const [name, open, fixture, stamped, latest] of [
  ["checkout", checkout, "checkout-v6", 7, 8],
  ["creator page", pages, "creator-pages-v0", 1, 2],
] as const) {
  test(`${name} refuses an unknown application_id without changing the file`, () => {
    load(fixture);
    edit("PRAGMA application_id=123456");
    refused(() => open("devnet"), `The ${name} file has an unknown network stamp`);
    expect(backups(file, stamped - 1)).toEqual([]);
  });
  test(`${name} stamp step only sets the two header fields`, () => {
    load(fixture);
    const exec = vi.spyOn(DatabaseSync.prototype, "exec");
    const prepare = vi.spyOn(DatabaseSync.prototype, "prepare");
    try {
      open("devnet");
      const statements = exec.mock.calls.map(([sql]) => sql);
      const begin = statements.lastIndexOf(
        "BEGIN IMMEDIATE",
        statements.indexOf(`PRAGMA user_version = ${stamped}`),
      );
      expect(begin).toBeGreaterThanOrEqual(0);
      expect(statements.slice(begin + 1, statements.indexOf("COMMIT", begin))).toEqual([
        "PRAGMA application_id = 1262572356",
        `PRAGMA user_version = ${stamped}`,
      ]);
      expect(
        prepare.mock.calls.map(([sql]) => sql).filter((sql) => !/^\s*(SELECT|PRAGMA|VACUUM)\b/i.test(sql)),
      ).toEqual([]);
    } finally {
      exec.mockRestore();
      prepare.mockRestore();
    }
  });
  test(`${name} refuses foreign rows before adoption`, () => {
    load(fixture);
    refused(() => open("mainnet"), `${name} file holds devnet`);
    expect(backups(file, stamped - 1)).toEqual([]);
  });
  test(`${name} refuses mixed rows on both networks`, () => {
    load(fixture);
    edit(
      name === "checkout"
        ? "INSERT INTO sessions(id,network,kind,app,return_url,source,packs,always_sell,created_at,updated_at) VALUES ('other','mainnet','app','app','url','app','[]',0,1,1)"
        : "UPDATE pages SET network='mainnet' WHERE id='frog'",
    );
    for (const network of ["mainnet", "devnet"] as const)
      refused(() => open(network), /both devnet and mainnet/);
  });
  test(`${name} accepts a matching stamp at the stamp step`, () => {
    load(fixture);
    open("devnet");
    const id = stamp(file);
    expect(id).not.toBe(0);
    // Back at the stamp step with the stamp kept, as the rollback leaves the file.
    edit(
      `${name === "checkout" ? ROLL_BACK_PAYOUTS : "DROP TABLE delegations;"} PRAGMA user_version = ${stamped - 1}`,
    );
    open("devnet");
    expect(stamp(file)).toBe(id);
    expect(version(file)).toBe(latest);
    expect(backups(file, stamped - 1).map(stamp)).toEqual([0, 0]);
  });
  test(`${name} remembers the network even with no rows`, () => {
    open("mainnet");
    expect(() => open("devnet")).toThrow(`${name} file holds mainnet`);
  });
  test(`${name} refuses a newer file`, () => {
    open("mainnet");
    const db = new DatabaseSync(file);
    db.exec(`PRAGMA user_version = ${latest + 1}`);
    db.close();
    refused(() => open("mainnet"), `${name} file has schema ${latest + 1}`);
  });
}

/** What the checkout rollback drops before it writes an older version: the two tables version 8 adds. */
const ROLL_BACK_PAYOUTS = "DROP TABLE payouts; DROP TABLE blocked;";

function stamp(path: string) {
  return inspect(path, (db) => db.prepare("PRAGMA application_id").get()?.application_id);
}
function edit(sql: string) {
  const db = new DatabaseSync(file);
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
}
function refused(open: () => unknown, reason: string | RegExp) {
  const original = readFileSync(file);
  expect(open).toThrow(reason);
  expect(readFileSync(file).equals(original)).toBe(true);
}
function shape(path: string) {
  return inspect(path, (db) =>
    db
      .prepare("SELECT type,name,sql FROM sqlite_master ORDER BY type,name")
      .all()
      .map(({ type, name, sql }) => ({
        type,
        name,
        sql: String(sql).replace('CREATE TABLE "sessions" (', "CREATE TABLE sessions ("),
        columns:
          type === "table"
            ? db.prepare("SELECT * FROM pragma_table_xinfo(?)").all(name)
            : type === "index"
              ? db.prepare("SELECT * FROM pragma_index_xinfo(?)").all(name)
              : null,
      })),
  );
}

test.each([1, 2, 3, 4, 5, 6])("checkout v%i refuses schema drift before enabling WAL", (v) => {
  load(`checkout-v${v}`);
  edit("PRAGMA journal_mode=DELETE; DROP INDEX one_session_per_purchase");
  refused(() => checkout("devnet"), `checkout file has an unknown schema at version ${v}`);
  expect(backups(file, v)).toEqual([]);
});
test("checkout names the branch-only v3 without usdc_kept_at", () => {
  load("checkout-v3");
  edit("ALTER TABLE sessions DROP COLUMN usdc_kept_at");
  refused(() => checkout("devnet"), /checkout file.*schema.*3.*usdc_kept_at/);
});
test("rolling back the stamp keeps new sessions and taking the step again preserves both snapshots", () => {
  load("checkout-v5");
  const store = openCheckoutStore({ file, network: "devnet" });
  store.open(
    {
      id: "after",
      app: "app",
      reference: null,
      returnUrl: "url",
      packs: [],
      depositToken: null,
    },
    123,
  );
  store.close();
  const withLooks = shape(backup(file, 7));
  const first = backup(file, 6);
  const bytes = readFileSync(first);
  expect(() => lastReaderBeforeStamp({ file })).toThrow("checkout file has schema 8, not 6");
  edit(`${ROLL_BACK_PAYOUTS} PRAGMA user_version = 6;`);
  expect(lastReaderBeforeStamp({ file })).toContainEqual(
    expect.objectContaining({ id: "after", app: "app" }),
  );

  expect(version(file)).toBe(6);
  expect(shape(file)).toEqual(withLooks);
  expect(stamp(file)).toBe(1262572356);
  const again = openCheckoutStore({ file, network: "devnet" });
  expect(again.get("after")).toMatchObject({ app: "app" });
  again.close();
  expect(version(file)).toBe(8);
  expect(readFileSync(first).equals(bytes)).toBe(true);
  expect(
    backups(file, 6)
      .map((path) => rows(path, "sessions").length)
      .sort(),
  ).toEqual([2, 3]);
});

test("a refused pages file leaves checkout running and logs the reason", async () => {
  const { checkoutRoutes } = await import("@/server/checkout/runtime");
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  const bad = new DatabaseSync(`${file}.pages`);
  bad.exec("CREATE TABLE other(id TEXT)");
  bad.close();
  try {
    expect(
      checkoutRoutes({ CHECKOUT_DB_FILE: file, TOKEN_PACK_ORIGIN: "https://kasor.test", NODE_ENV: "test" }),
    ).toHaveProperty("routes");
    expect(log).toHaveBeenCalledWith(
      expect.stringMatching(/community-pages-off.*reason.*creator page file.*schema/),
    );
  } finally {
    log.mockRestore();
    Reflect.deleteProperty(globalThis, Symbol.for("kasor.checkout"));
  }
});

test("an unstamped checkout in DELETE mode migrates and opens in WAL mode", () => {
  load("checkout-v5");
  edit("PRAGMA journal_mode = DELETE");
  checkout("devnet");
  expect(inspect(file, (db) => db.prepare("PRAGMA journal_mode").get()?.journal_mode)).toBe("wal");
});

test("a foreign stamp is refused even at the stamp step", () => {
  checkout("mainnet");
  edit(`PRAGMA journal_mode=DELETE; ${ROLL_BACK_PAYOUTS} PRAGMA user_version=6`);
  refused(() => checkout("devnet"), "checkout file holds mainnet");
  expect(backups(file, 6)).toEqual([]);
});

test("a conflicting v2 signature is refused before any change of journal mode", () => {
  load("checkout-v2");
  edit(
    "PRAGMA journal_mode=DELETE; UPDATE sessions SET swap_signature=(SELECT sale_signature FROM sessions WHERE sale_signature IS NOT NULL) WHERE purchase_id='p-b'",
  );
  refused(() => checkout("devnet"), /one session's sale and another's swap/);
});

test("refusing an interrupted WAL leaves the database, WAL and shared memory byte-identical", () => {
  load("checkout-v5");
  edit(
    "PRAGMA journal_mode=WAL; DELETE FROM sessions; DELETE FROM session_purchases; DELETE FROM chain_signatures",
  );
  const child = spawnSync(process.execPath, [
    "-e",
    `
 const {DatabaseSync}=require("node:sqlite")
 const db=new DatabaseSync(process.argv[1])
 db.exec("PRAGMA wal_autocheckpoint=0; INSERT INTO sessions(id,network,kind,app,return_url,source,packs,always_sell,created_at,updated_at) VALUES ('in-wal','devnet','app','ben-perps','url','app','[]',0,1,1)")
 process.kill(process.pid,"SIGKILL")
 `,
    file,
  ]);
  expect(child.signal, child.stderr.toString()).toBe("SIGKILL");
  const paths = [file, `${file}-wal`, `${file}-shm`];
  const files = readdirSync(dir);
  const original = paths.map((path) => readFileSync(path));
  expect(original[1].length).toBeGreaterThan(32);
  expect(() => checkout("mainnet")).toThrow(
    new Error("The checkout file holds devnet rows; this server is mainnet"),
  );
  expect(readdirSync(dir)).toEqual(files);
  for (const [index, path] of paths.entries())
    expect(readFileSync(path).equals(original[index]), path).toBe(true);
  const store = openCheckoutStore({ file, network: "devnet" });
  try {
    expect(store.get("in-wal")).toMatchObject({ app: "ben-perps" });
  } finally {
    store.close();
  }
});

test("refuses the developer branch's stamped v6 with v5 tables untouched", () => {
  load("checkout-v5");
  edit("PRAGMA user_version = 6; PRAGMA application_id = 1262572356");
  refused(() => checkout("devnet"), /stamped.*version 6.*version 5 tables/i);
  expect(backups(file, 6)).toEqual([]);
});

test("a version 5 header over the look tables is not a version 5 backup", () => {
  loadMainCheckout(file);
  edit("PRAGMA user_version = 5");
  refused(() => checkout("devnet"), /unknown schema at version 5/);
  expect(backups(file, 5)).toEqual([]);
});

test("version 7 requires its network stamp", () => {
  loadMainCheckout(file);
  edit("PRAGMA user_version = 7");
  refused(() => checkout("devnet"), /lacks its network stamp/);
});

test("main's v6 gains only a stamp and version after a backup, then the payout tables, keeping the App's look and image", () => {
  loadMainCheckout(file);
  const look = {
    colors: { accent: "#bbbbbb", text: "#ffffff", background: "#000000" },
    ribbon: "hide",
    reveal: "none",
    packImage: "hash",
  };
  const db = new DatabaseSync(file);
  try {
    db.prepare("INSERT INTO look_images(hash,data,created_at) VALUES ('hash','image',123)").run();
    db.prepare(`INSERT INTO sessions(id,network,kind,app,return_url,source,packs,always_sell,created_at,updated_at,look)
      VALUES ('one','devnet','app','ben','url','app','[]',0,123,123,?)`).run(JSON.stringify(look));
  } finally {
    db.close();
  }
  expect(version(file)).toBe(6);
  expect(stamp(file)).toBe(0);
  const schema = shape(file);
  const sessions = rows(file, "sessions");
  const images = rows(file, "look_images");
  refused(() => checkout("mainnet"), /checkout file holds devnet/);
  expect(backups(file, 6)).toEqual([]);
  const store = openCheckoutStore({ file, network: "devnet" });
  try {
    expect(store.get("one")).toMatchObject({ look });
    expect(store.lookImage("hash")).toBe("image");
  } finally {
    store.close();
  }
  const copy = backup(file, 6);
  expect(version(copy)).toBe(6);
  expect(stamp(copy)).toBe(0);
  const stamped = backup(file, 7);
  expect(version(stamped)).toBe(7);
  expect(stamp(stamped)).toBe(1262572356);
  for (const path of [copy, stamped, file]) {
    expect(rows(path, "sessions")).toEqual(sessions);
    expect(rows(path, "look_images")).toEqual(images);
  }
  expect(shape(copy)).toEqual(schema);
  expect(shape(stamped)).toEqual(schema);
  // Version 8 adds the payout and switch tables and changes nothing else.
  expect(shape(file).filter(({ name }) => !/payouts|blocked/.test(String(name)))).toEqual(schema);
  expect(version(file)).toBe(8);
  expect(stamp(file)).toBe(1262572356);
  const bytes = readFileSync(file);
  checkout("devnet");
  expect(readFileSync(file).equals(bytes)).toBe(true);
  expect(readdirSync(dir).filter((name) => name.endsWith(".bak"))).toHaveLength(2);
});
