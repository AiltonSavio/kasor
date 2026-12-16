import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getBase58Decoder } from "@solana/kit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { operatorReply, type PaidPurchase } from "@/server/checkout/operator";
import { MEMO_PROGRAM, PAYOUT_MEMO, payoutFromTransaction, payoutReply } from "@/server/checkout/payouts";
import { recordReply } from "@/server/checkout/record";
import { openCheckoutStore, validateCheckout } from "@/server/checkout/store";
import { backup } from "./helpers/recordBackups";

// Kasor owes Ben $0.75 and Carla $0.25. The operator signs one transaction from Kasor's wallet that pays both and
// carries the payout memo, then reports its signature: the server reads the transaction itself and records what each
// received. What it paid is never taken from the request.
const T0 = 1_800_000_000_000;
const KASOR = "KasoR11111111111111111111111111111111111111";
const BEN = "9xBen2222222222222222222222222222222222222";
const CARLA = "7xCar4444444444444444444444444444444444444";
const ANA = "8xAnA1111111111111111111111111111111111111";
const USDC = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const KEY = "the operator".repeat(2);
const SIG = "5".repeat(88);

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "checkout-payouts-"));
  file = join(dir, "checkout.sqlite");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const memoData = (text: string) => getBase58Decoder().decode(new TextEncoder().encode(text));
const balance = (owner: string, amount: bigint, mint = USDC) => ({
  owner,
  mint,
  uiTokenAmount: { amount: amount.toString(), decimals: 6 },
});
/** `getTransaction`'s `json` answer for a transfer from Kasor's wallet: each wallet's USDC before and after. */
function transaction(
  over: {
    memo?: string | null;
    err?: unknown;
    before?: Record<string, bigint>;
    after?: Record<string, bigint>;
    signer?: string;
  } = {},
) {
  const before = over.before ?? { [KASOR]: 5_000_000n, [BEN]: 0n, [CARLA]: 100_000n };
  const after = over.after ?? { [KASOR]: 4_000_000n, [BEN]: 750_000n, [CARLA]: 350_000n };
  const memo = over.memo === undefined ? PAYOUT_MEMO : over.memo;
  return {
    slot: 900,
    blockTime: 1_800_000_000,
    meta: {
      err: over.err ?? null,
      preTokenBalances: Object.entries(before).map(([owner, amount]) => balance(owner, amount)),
      postTokenBalances: Object.entries(after).map(([owner, amount]) => balance(owner, amount)),
    },
    transaction: {
      message: {
        header: { numRequiredSignatures: 1 },
        accountKeys: [over.signer ?? KASOR, MEMO_PROGRAM, TOKEN_PROGRAM],
        instructions: [
          ...(memo === null ? [] : [{ programIdIndex: 1, accounts: [], data: memoData(memo) }]),
          { programIdIndex: 2, accounts: [], data: "3" },
        ],
      },
    },
  };
}

describe("a payout read from its transaction", () => {
  it("pays each wallet what its USDC rose by, from the one wallet that signed and whose USDC fell", () => {
    expect(payoutFromTransaction(transaction(), USDC)).toEqual({
      failed: false,
      payer: KASOR,
      paid: [
        { payee: BEN, amount: 750_000n },
        { payee: CARLA, amount: 250_000n },
      ],
      slot: 900n,
    });
  });

  it("is none while the chain has no finalized transaction for the signature", () => {
    expect(payoutFromTransaction(null, USDC)).toBeUndefined();
  });

  it("refuses a transfer without the payout memo: a sale or a gift is never read as a payout", () => {
    expect(payoutFromTransaction(transaction({ memo: null }), USDC)).toBe("invalid");
    expect(payoutFromTransaction(transaction({ memo: "cc-123:open" }), USDC)).toBe("invalid");
  });

  it("pays nobody from a transaction that failed", () => {
    expect(
      payoutFromTransaction(transaction({ err: { InstructionError: [1, "Custom"] } }), USDC),
    ).toMatchObject({
      failed: true,
      paid: [],
    });
  });

  it("refuses money that does not add up, another mint, and a payer that did not sign", () => {
    const short = { [KASOR]: 4_500_000n, [BEN]: 750_000n, [CARLA]: 350_000n };
    expect(payoutFromTransaction(transaction({ after: short }), USDC)).toBe("invalid");
    const twoPayers = { [KASOR]: 4_500_000n, [BEN]: 750_000n, [CARLA]: 350_000n, [ANA]: 0n };
    const before = { [KASOR]: 5_000_000n, [BEN]: 0n, [CARLA]: 100_000n, [ANA]: 500_000n };
    expect(payoutFromTransaction(transaction({ before, after: twoPayers }), USDC)).toBe("invalid");
    expect(payoutFromTransaction(transaction(), "So11111111111111111111111111111111111111112")).toBe(
      "invalid",
    );
    expect(payoutFromTransaction(transaction({ signer: ANA }), USDC)).toBe("invalid");
  });
});

describe("the operator reporting a payout", () => {
  const post = (body: unknown, key: string | null = KEY) =>
    new Request("http://localhost/api/internal/checkout-payouts", {
      method: "POST",
      headers: key ? { authorization: `Bearer ${key}` } : {},
      body: JSON.stringify(body),
    });
  function world(tx: unknown = transaction()) {
    const store = openCheckoutStore({ file, network: "devnet" });
    const asked: string[] = [];
    const deps = {
      key: KEY,
      store,
      readPayout: async (signature: string) => {
        asked.push(signature);
        return payoutFromTransaction(tx, USDC);
      },
      now: () => T0,
    };
    return { store, deps, asked };
  }

  it("records what the chain says each wallet was paid, whatever the request claims", async () => {
    const { store, deps } = world();
    const response = await payoutReply(post({ signature: SIG, paid: [{ payee: ANA, amount: "9" }] }), deps);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      signature: SIG,
      payer: KASOR,
      paid: [
        { payee: BEN, amount: "750000" },
        { payee: CARLA, amount: "250000" },
      ],
    });
    expect(store.paidTo(BEN)).toBe(750_000n);
    expect(store.paidTo(CARLA)).toBe(250_000n);
    expect(store.paidTo(ANA)).toBe(0n);
  });

  it("records a payout once however often it is reported", async () => {
    const { store, deps } = world();
    for (let i = 0; i < 3; i++) expect((await payoutReply(post({ signature: SIG }), deps)).status).toBe(200);
    expect(store.paidTo(BEN)).toBe(750_000n);
    expect(store.payouts()).toHaveLength(2);
  });

  it("records nothing for a transaction not finalized, failed, or not a payout", async () => {
    for (const [tx, status, code] of [
      [null, 409, "NOT_FINAL"],
      [transaction({ err: "x" }), 422, "NOT_A_PAYOUT"],
      [transaction({ memo: null }), 422, "NOT_A_PAYOUT"],
    ] as const) {
      const { store, deps } = world(tx);
      const response = await payoutReply(post({ signature: SIG }), deps);
      expect([response.status, (await response.json()).code]).toEqual([status, code]);
      expect(store.payouts()).toEqual([]);
      store.close();
      rmSync(file);
    }
  });

  it("refuses a stranger and a malformed signature before reading the chain", async () => {
    const { store, deps, asked } = world();
    expect((await payoutReply(post({ signature: SIG }, null), deps)).status).toBe(401);
    expect((await payoutReply(post({ signature: SIG }, `${KEY}x`), deps)).status).toBe(401);
    expect((await payoutReply(post({ signature: SIG }), { ...deps, key: undefined })).status).toBe(404);
    expect((await payoutReply(post({ signature: "not a signature" }), deps)).status).toBe(400);
    expect((await payoutReply(post({}), deps)).status).toBe(400);
    expect(asked).toEqual([]);
    expect(store.payouts()).toEqual([]);
  });

  it("shows in the record: every payout, and each wallet's total paid whatever the dates asked", async () => {
    const { store, deps } = world();
    await payoutReply(post({ signature: SIG }), deps);
    store.recordPayout("6".repeat(88), [{ payee: BEN, amount: 100_000n }], 901n, T0 + 1);
    const ask = (query = "") =>
      recordReply(
        new Request(`http://localhost/api/internal/checkout-rips${query}`, {
          headers: { authorization: `Bearer ${KEY}` },
        }),
        { key: KEY, record: async () => [], ownerRecord: async () => [], payouts: store.payouts },
      );
    const body = await (await ask("?from=2020-01-01&to=2020-01-02")).json();
    expect(body.paid).toEqual({ [BEN]: "850000", [CARLA]: "250000" });
    expect(body.payouts.map((p: { signature: string }) => p.signature)).toEqual(["6".repeat(88), SIG, SIG]);
    expect((await (await ask(`?owner=${CARLA}`)).json()).paid).toEqual({ [CARLA]: "250000" });
  });
});

describe("the operator's view of sales and pages", () => {
  const PAGE = "c".repeat(32);
  const FROG = "FroG333333333333333333333333333333333333pump";
  const sale = (id: string, over: Partial<PaidPurchase> = {}): PaidPurchase => ({
    id,
    createdAt: T0,
    wallet: ANA,
    packType: "pokemon_25",
    price: 25_000_000,
    signature: `pay-${id}`,
    delivered: true,
    resolved: false,
    ...over,
  });
  function world(setting: string[] = []) {
    const store = openCheckoutStore({ file, network: "devnet" });
    const db = new DatabaseSync(file);
    db.exec(`
      INSERT INTO sessions (id, network, kind, source, wallet, page_id, page_revision, packs, always_sell,
        deposit_token, secret_hash, created_at, updated_at)
        VALUES ('${"a".repeat(32)}', 'devnet', 'public', 'button', '${ANA}', '${PAGE}', 3, '["pokemon_25"]', 0,
        '${FROG}', 'hash-a', ${T0}, ${T0});
      UPDATE sessions SET purchase_id = 'from-button', updated_at = ${T0 + 1} WHERE id = '${"a".repeat(32)}';
      INSERT INTO sessions (id, network, kind, source, app, return_url, packs, always_sell, created_at, updated_at)
        VALUES ('${"b".repeat(32)}', 'devnet', 'app', 'app', 'ben-perps', 'https://perps.example/deposit',
        '["pokemon_25"]', 0, ${T0}, ${T0});
      UPDATE sessions SET purchase_id = 'from-app', pack_fee_bps = 200 WHERE id = '${"b".repeat(32)}';`);
    db.close();
    const deps = {
      key: KEY,
      store,
      paid: () => [sale("plain"), sale("from-button"), sale("from-app"), sale("no-price", { price: null })],
      pages: () => [{ id: PAGE, owner: BEN, mint: FROG, title: "FROG", live: true }],
      blockedBySetting: () => setting,
      now: () => T0,
    };
    const ask = (body?: unknown, key = KEY) =>
      operatorReply(
        new Request("http://localhost/api/internal/operator", {
          method: body ? "POST" : "GET",
          headers: { authorization: `Bearer ${key}` },
          body: body ? JSON.stringify(body) : undefined,
        }),
        deps,
      );
    return { store, ask };
  }

  it("lists every paid pack with the door it came through", async () => {
    const { ask } = world();
    const body = await (await ask()).json();
    expect(
      body.sales.map((s: Record<string, unknown>) => [s.purchase, s.channel, s.page ?? s.app ?? null]),
    ).toEqual([
      ["plain", "kasor", null],
      ["from-button", "button", PAGE],
      ["from-app", "app", "ben-perps"],
    ]);
    expect(body.sales[0]).toMatchObject({
      price: "25000000",
      paymentSignature: "pay-plain",
      delivered: true,
    });
    expect(body.pages).toEqual([{ id: PAGE, owner: BEN, mint: FROG, title: "FROG", live: true }]);
  });

  it("switches a page off and back on, and leaves a page switched off by the server's setting alone", async () => {
    const { store, ask } = world([FROG]);
    expect((await (await ask({ target: PAGE, blocked: true })).json()).blocked).toEqual([
      { target: FROG, by: "setting" },
      { target: PAGE, by: "operator" },
    ]);
    expect(store.blocked()).toEqual([PAGE]);
    await ask({ target: PAGE, blocked: true });
    expect(store.blocked()).toEqual([PAGE]);
    expect((await (await ask({ target: PAGE, blocked: false })).json()).blocked).toEqual([
      { target: FROG, by: "setting" },
    ]);
  });

  it("refuses a stranger and a target that is no page, wallet or mint", async () => {
    const { store, ask } = world();
    expect((await ask({ target: PAGE, blocked: true }, `${KEY}x`)).status).toBe(401);
    expect((await ask({ target: "everything", blocked: true })).status).toBe(400);
    expect((await ask({ target: PAGE })).status).toBe(400);
    expect(store.blocked()).toEqual([]);
  });
});

describe("a version 7 checkout file opened by version 8", () => {
  it("keeps every session after a copy and adds only the payout and switch tables", () => {
    // Version 8 only adds two tables, so a version 7 file is a version 8 file without them.
    openCheckoutStore({ file, network: "devnet" }).close();
    const db = new DatabaseSync(file);
    db.exec(`DROP TABLE payouts; DROP TABLE blocked;
      INSERT INTO sessions (id, network, kind, source, wallet, packs, always_sell, secret_hash, created_at, updated_at)
        VALUES ('${"d".repeat(32)}', 'devnet', 'public', 'direct', '${ANA}', '["pokemon_25"]', 0, 'hash', ${T0}, ${T0});
      PRAGMA user_version = 7;`);
    db.close();
    const store = openCheckoutStore({ file, network: "devnet" });
    expect(store.get("d".repeat(32))).toMatchObject({ wallet: ANA });
    expect(store.payouts()).toEqual([]);
    expect(store.blocked()).toEqual([]);
    store.close();
    const copy = new DatabaseSync(backup(file, 7), { readOnly: true });
    expect(copy.prepare("SELECT id FROM sessions").all()).toEqual([{ id: "d".repeat(32) }]);
    expect(copy.prepare("SELECT name FROM sqlite_master WHERE name IN ('payouts', 'blocked')").all()).toEqual(
      [],
    );
    copy.close();
    const reopened = new DatabaseSync(file);
    expect(reopened.prepare("PRAGMA user_version").get()).toEqual({ user_version: 8 });
    reopened.close();
  });

  it("rolls back to the version 7 build by dropping the two tables, and gets its rows back going forward", () => {
    const store = openCheckoutStore({ file, network: "devnet" });
    store.recordPayout(SIG, [{ payee: BEN, amount: 125_000n }], 7n, T0);
    store.setBlocked(BEN, true, T0);
    store.close();
    // The README's rollback: keep the rows, drop the two tables, write version 7.
    const db = new DatabaseSync(file);
    const payouts = db.prepare("SELECT * FROM payouts").all();
    const blocked = db.prepare("SELECT * FROM blocked").all();
    db.exec("DROP TABLE payouts; DROP TABLE blocked; PRAGMA user_version = 7;");
    expect(() => validateCheckout(db, 7)).not.toThrow();
    db.close();
    // Going forward recreates them empty; the kept rows go back in.
    openCheckoutStore({ file, network: "devnet" }).close();
    const back = new DatabaseSync(file);
    for (const r of payouts)
      back.prepare("INSERT INTO payouts VALUES (?, ?, ?, ?, ?, ?)").run(...Object.values(r));
    for (const r of blocked) back.prepare("INSERT INTO blocked VALUES (?, ?, ?)").run(...Object.values(r));
    back.close();
    const forward = openCheckoutStore({ file, network: "devnet" });
    expect([forward.paidTo(BEN), forward.blocked()]).toEqual([125_000n, [BEN]]);
    forward.close();
  });
});
