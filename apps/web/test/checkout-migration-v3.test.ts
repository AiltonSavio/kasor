import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openCheckoutStore } from "@/server/checkout/store";

const T0 = 1_800_000_000_000;
const SALE = `${"5".repeat(87)}1`;
const SWAP = `${"7".repeat(87)}3`;
/** Above the largest signed 64-bit integer: a token's base units can be. */
const HUGE = "18446744073709551615";

/** A version-2 checkout file exactly as the deposit-token release wrote it. */
const V2 = `
CREATE TABLE sessions (
  id TEXT PRIMARY KEY, network TEXT NOT NULL, app TEXT NOT NULL, reference TEXT, return_url TEXT NOT NULL,
  packs TEXT NOT NULL, always_sell INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  purchase_id TEXT, ended TEXT CHECK (ended IN ('sold','kept','abandoned')), ended_at INTEGER,
  sale_signature TEXT UNIQUE, sale_amount INTEGER, pending_sale TEXT, continued_in TEXT, claimed_at INTEGER
);
CREATE UNIQUE INDEX one_session_per_purchase ON sessions (purchase_id) WHERE purchase_id IS NOT NULL;
CREATE INDEX sessions_by_app ON sessions (app, created_at);
ALTER TABLE sessions ADD COLUMN deposit_token TEXT;
ALTER TABLE sessions ADD COLUMN pack_fee_bps INTEGER;
ALTER TABLE sessions ADD COLUMN swap_signature TEXT;
ALTER TABLE sessions ADD COLUMN swap_mint TEXT;
ALTER TABLE sessions ADD COLUMN swap_amount TEXT;
ALTER TABLE sessions ADD COLUMN swap_decimals INTEGER;
CREATE UNIQUE INDEX one_session_per_swap ON sessions (swap_signature) WHERE swap_signature IS NOT NULL;
`;

const id = (c: string) => c.repeat(32);

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "checkout-v3-"));
  file = join(dir, "checkout.sqlite");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function writeV2(rows: string): void {
  const db = new DatabaseSync(file);
  db.exec(`BEGIN; ${V2} ${rows} PRAGMA user_version = 2; COMMIT;`);
  db.close();
}

const insert = (columns: Record<string, string | number | null>) => {
  const base = {
    network: "devnet",
    app: "ben-perps",
    reference: null,
    return_url: "https://perps.example/deposit",
    packs: '["pokemon_25"]',
    always_sell: 0,
    created_at: T0,
    updated_at: T0,
  };
  const all = { ...base, ...columns };
  const sql = (v: string | number | null) =>
    v === null ? "NULL" : typeof v === "number" ? String(v) : `'${v}'`;
  return `INSERT INTO sessions (${Object.keys(all).join(", ")}) VALUES (${Object.values(all).map(sql).join(", ")});`;
};

describe("a version 2 checkout file opened by version 3", () => {
  it("keeps every App session's values, as an App session", () => {
    writeV2(
      [
        insert({ id: id("a"), reference: "ana-17" }),
        insert({ id: id("b"), purchase_id: "p-b", pack_fee_bps: 200 }),
        insert({
          id: id("c"),
          purchase_id: "p-c",
          pack_fee_bps: 200,
          ended: "sold",
          ended_at: T0 + 5,
          sale_signature: SALE,
          sale_amount: 31_000_000,
          deposit_token: "So11111111111111111111111111111111111111112",
          swap_signature: SWAP,
          swap_mint: "So11111111111111111111111111111111111111112",
          swap_amount: HUGE,
          swap_decimals: 9,
          claimed_at: T0 + 9,
        }),
        insert({ id: id("d"), purchase_id: "p-d", pending_sale: `${"8".repeat(87)}4` }),
        insert({ id: id("e"), ended: "abandoned", ended_at: T0 + 1, continued_in: id("b") }),
        insert({ id: id("f"), purchase_id: "p-f", ended: "kept", ended_at: T0 + 2, always_sell: 0 }),
      ].join("\n"),
    );
    const store = openCheckoutStore({ file, network: "devnet" });
    expect(store.get(id("a"))).toMatchObject({
      kind: "app",
      app: "ben-perps",
      reference: "ana-17",
      returnUrl: "https://perps.example/deposit",
      packs: ["pokemon_25"],
      alwaysSell: false,
      purchaseId: null,
      packFeeBps: null,
      ended: null,
      claimedAt: null,
    });
    expect(store.get(id("b"))).toMatchObject({ kind: "app", purchaseId: "p-b", packFeeBps: 200 });
    expect(store.get(id("c"))).toMatchObject({
      kind: "app",
      ended: "sold",
      endedAt: T0 + 5,
      saleSignature: SALE,
      saleAmount: 31_000_000n,
      depositToken: "So11111111111111111111111111111111111111112",
      swap: {
        signature: SWAP,
        mint: "So11111111111111111111111111111111111111112",
        amount: BigInt(HUGE),
        decimals: 9,
      },
      claimedAt: T0 + 9,
    });
    expect(store.get(id("d"))).toMatchObject({ pendingSale: { signature: `${"8".repeat(87)}4` } });
    expect(store.get(id("e"))).toMatchObject({ ended: "abandoned", continuedIn: id("b") });
    expect(store.get(id("f"))).toMatchObject({ ended: "kept", purchaseId: "p-f" });
    expect(
      store
        .withPurchase("ben-perps")
        .map((s) => s.id)
        .sort(),
    ).toEqual([id("b"), id("c"), id("d"), id("f")]);
    store.close();
  });

  it("keeps a copy of the version 2 file to roll back to", () => {
    writeV2(insert({ id: id("a") }));
    openCheckoutStore({ file, network: "devnet" }).close();
    expect(existsSync(`${file}.v2.bak`)).toBe(true);
    const backup = new DatabaseSync(`${file}.v2.bak`);
    expect(backup.prepare("PRAGMA user_version").get()).toEqual({ user_version: 2 });
    backup.close();
  });

  it("stops, naming the signature, when one transaction is a sale in one session and a swap in another", () => {
    writeV2(
      [
        insert({ id: id("a"), ended: "sold", ended_at: T0, sale_signature: SALE, sale_amount: 1 }),
        insert({
          id: id("b"),
          ended: "sold",
          ended_at: T0,
          sale_signature: `${"6".repeat(87)}2`,
          sale_amount: 1,
          swap_signature: SALE,
          swap_mint: "Mint",
          swap_amount: "1",
          swap_decimals: 6,
        }),
      ].join("\n"),
    );
    expect(() => openCheckoutStore({ file, network: "devnet" })).toThrow(SALE);
    const still = new DatabaseSync(file);
    expect(still.prepare("PRAGMA user_version").get()).toEqual({ user_version: 2 });
    still.close();
  });
});

describe("the version 3 file's own rules", () => {
  it("refuses a public session that carries an App's fields, and an App session without its App", () => {
    const store = openCheckoutStore({ file, network: "devnet" });
    store.close();
    const db = new DatabaseSync(file);
    const row = (over: string) =>
      `INSERT INTO sessions (id, network, kind, packs, created_at, updated_at, ${over})`;
    expect(() =>
      db.exec(
        `${row("wallet, source, app, return_url, always_sell, secret_hash")} VALUES ('${id("a")}', 'devnet', 'public', '[]', 0, 0, 'Ana', 'direct', 'ben-perps', 'https://x.example/', 0, 'h')`,
      ),
    ).toThrow(/CHECK constraint failed/);
    expect(() =>
      db.exec(
        `${row("wallet, source, always_sell, claimed_at, secret_hash")} VALUES ('${id("b")}', 'devnet', 'public', '[]', 0, 0, 'Ana', 'direct', 0, 5, 'h')`,
      ),
    ).toThrow(/CHECK constraint failed/);
    expect(() =>
      db.exec(`${row("source, always_sell")} VALUES ('${id("c")}', 'devnet', 'app', '[]', 0, 0, 'app', 0)`),
    ).toThrow(/CHECK constraint failed/);
    expect(() =>
      db.exec(
        `${row("wallet, source, always_sell, secret_hash")} VALUES ('${id("d")}', 'devnet', 'public', '[]', 0, 0, 'Ana', 'page', 0, 'h')`,
      ),
    ).toThrow(/CHECK constraint failed/);
    expect(() =>
      db.exec(
        `${row("wallet, source, always_sell")} VALUES ('${id("e")}', 'devnet', 'public', '[]', 0, 0, 'Ana', 'direct', 0)`,
      ),
    ).toThrow(/CHECK constraint failed/);
    db.exec(
      `${row("wallet, source, always_sell, secret_hash")} VALUES ('${id("f")}', 'devnet', 'public', '[]', 0, 0, 'Ana', 'direct', 0, 'h')`,
    );
    db.close();
  });

  it("refuses a change to what a session was opened with", () => {
    const store = openCheckoutStore({ file, network: "devnet" });
    store.openPublic(
      {
        id: id("a"),
        wallet: "Ana",
        destination: "Frog",
        source: "direct",
        packs: ["pokemon_25"],
        secretHash: "h",
      },
      T0,
    );
    store.close();
    const db = new DatabaseSync(file);
    for (const set of [
      "wallet = 'Ben'",
      "deposit_token = 'Other'",
      "source = 'page'",
      `packs = '["pokemon_1000"]'`,
      "kind = 'app'",
    ])
      expect(() => db.exec(`UPDATE sessions SET ${set} WHERE id = '${id("a")}'`), set).toThrow(
        /a checkout session keeps what it was opened with/,
      );
    db.close();
  });

  it("takes one write per revision: a second claim read at the same moment is refused", () => {
    writeV2(
      insert({
        id: id("a"),
        purchase_id: "p",
        ended: "sold",
        ended_at: T0,
        sale_signature: SALE,
        sale_amount: 1,
      }),
    );
    const store = openCheckoutStore({ file, network: "devnet" });
    const read = store.get(id("a"));
    if (read?.kind !== "app") throw new Error("no App session");
    expect(store.claim(read, T0 + 1)).toBe(true);
    expect(store.claim(read, T0 + 1)).toBe(false);
    store.close();
  });

  it("remembers every Purchase a session held, and gives a Purchase to one session only", () => {
    const store = openCheckoutStore({ file, network: "devnet" });
    for (const c of ["a", "b"])
      store.openPublic(
        {
          id: id(c),
          wallet: "Ana",
          destination: "Frog",
          source: "direct",
          packs: ["pokemon_25"],
          secretHash: "h",
        },
        T0,
      );
    const bindNow = (c: string, purchase: string) =>
      store.bind(store.get(id(c)) as never, purchase, null, T0);
    expect(bindNow("a", "p1")).toBe(true);
    expect(bindNow("a", "p2")).toBe(true);
    expect(bindNow("b", "p1")).toBe(false);
    expect(store.purchasesOf(id("a"))).toEqual(["p1", "p2"]);
    store.close();
  });

  it("issues one swap at a time, keeps its signed bytes, and holds a swap that landed unproven", () => {
    const store = openCheckoutStore({ file, network: "devnet" });
    store.openPublic(
      {
        id: id("a"),
        wallet: "Ana",
        destination: "Frog",
        source: "direct",
        packs: ["pokemon_25"],
        secretHash: "h",
      },
      T0,
    );
    const now = () => store.get(id("a")) as NonNullable<ReturnType<typeof store.get>>;
    const issued = { messageHash: "m1", validUntil: 100n, inAmount: 42n, minOut: 41_000n, issuedAt: T0 };
    expect(store.issueSwap(now(), issued, T0)).toBe(false);
    expect(store.end(now(), "sold", T0, { signature: SALE, amount: 42n, slot: 10n })).toBe(true);
    expect(store.swapSent(now(), { signature: SWAP, validUntil: 100n, bytes: "AA==" }, T0)).toBe(false);
    expect(store.issueSwap(now(), issued, T0)).toBe(true);
    expect(store.swapSent(now(), { signature: SWAP, validUntil: 100n, bytes: "AA==" }, T0)).toBe(true);
    expect(now()).toMatchObject({
      issuedSwap: { inAmount: 42n },
      pendingSwap: { signature: SWAP, bytes: "AA==" },
    });
    expect(store.issueSwap(now(), { ...issued, messageHash: "m2" }, T0)).toBe(false);
    expect(store.swapUnverified(now(), { signature: SWAP, reason: "paid another token" }, T0)).toBe(true);
    expect(now()).toMatchObject({ pendingSwap: null, unverifiedSwap: { signature: SWAP } });
    expect(store.issueSwap(now(), { ...issued, messageHash: "m3" }, T0)).toBe(false);
    store.close();
  });

  it("counts a transaction once across sales and swaps", () => {
    const store = openCheckoutStore({ file, network: "devnet" });
    for (const c of ["a", "b"])
      store.openPublic(
        {
          id: id(c),
          wallet: "Ana",
          destination: "Frog",
          source: "direct",
          packs: ["pokemon_25"],
          secretHash: "h",
        },
        T0,
      );
    const a = store.get(id("a"));
    const b = store.get(id("b"));
    if (!a || !b) throw new Error("not opened");
    expect(store.end(a, "sold", T0, { signature: SALE, amount: 1n, slot: 10n })).toBe(true);
    expect(store.end(b, "sold", T0, { signature: SWAP, amount: 1n, slot: 11n })).toBe(true);
    const soldA = store.get(id("a"));
    if (!soldA) throw new Error("gone");
    expect(store.swapped(soldA, { signature: SWAP, mint: "Frog", amount: 5n, decimals: 6 }, T0)).toBe(false);
    store.close();
  });
});

describe("a checkout file from before looks", () => {
  it("opens every older App session with no look, keeps a copy, and fixes the look like the other terms", () => {
    writeV2(insert({ id: id("a"), reference: "ana-17" }));
    const store = openCheckoutStore({ file, network: "devnet" });
    expect(store.get(id("a"))).toMatchObject({ kind: "app", look: null });
    store.close();
    expect(existsSync(`${file}.v5.bak`)).toBe(true);
    const db = new DatabaseSync(file);
    expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: 6 });
    expect(() =>
      db.prepare("UPDATE sessions SET look = ? WHERE id = ?").run('{"reveal":"none"}', id("a")),
    ).toThrow(/keeps what it was opened with/);
    db.close();
  });
});
