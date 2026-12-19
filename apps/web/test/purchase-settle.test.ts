import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AccountRole,
  address,
  appendTransactionMessageInstructions,
  type Blockhash,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createTransactionMessage,
  decompileTransactionMessage,
  getBase58Decoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  getTransactionEncoder,
  type KeyPairSigner,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { composePackPayment, issuedPayment } from "@/lib/composedPayment";
import type { Block, ProofRpc } from "@/server/purchases/expiryProof";
import { checkPackMessage } from "@/server/purchases/packTx";
import { createPurchaseService, type PurchaseDeps, type PurchaseService } from "@/server/purchases/service";
import { HOLD_MS, OVERDUE_MS, openPurchaseStore, type PurchaseStore } from "@/server/purchases/store";
import { signedBy } from "./support/issuedPack";
import { newPlayer, openAnswer, packFactory, sendTransaction, signAs } from "./support/packs";

const T0 = 1_800_000_000_000;
const CARD_1 = "97nxKhmvVzGKsUR9EyknyY97DmfQ4JHbRamdVHxqeHcf";
const CARD_2 = "7pebbyJDA73jGcnPoxkStRpGR8GR73DMqYALXKTqZ2kt";
const CARD_3 = "C27QaV5qwJ7Wo5Qx7Xrw9SZUAmpCBYBicay4K5K6QfZc";
type Status = { status: "processed" | "confirmed" | "finalized"; err: boolean; slot: number };

async function world() {
  const factory = await packFactory();
  const w = {
    factory,
    now: T0,
    price: 50_000_000 as number | undefined,
    alerts: [] as string[],
    journal: [] as string[],
    generateCalls: 0,
    generate: undefined as undefined | ((player: string) => Promise<{ status: number; body: unknown }>),
    submits: [] as string[],
    submit: undefined as
      | undefined
      | ((signed: string) => Promise<{ status: number; body: unknown; retryAfterMs?: number }>),
    opens: [] as string[],
    open: undefined as
      | undefined
      | ((memo: string) => Promise<{ status: number; body: unknown; retryAfterMs?: number }>),
    contextSlot: 5000,
    validHashes: undefined as Set<string> | undefined,
    /** Lookup tables on chain, by address; `tablesDown` makes every read of them fail. */
    tables: new Map<string, string[]>(),
    tablesDown: false,
    statuses: new Map<string, Status>(),
    statusCalls: [] as string[][],
    statusDown: false,
    sent: [] as string[],
    transactions: new Map<string, unknown>(),
    raw: new Map<
      string,
      {
        transaction: string;
        slot: number;
        blockTime: number;
        err: boolean;
        loaded?: { writable: string[]; readonly: string[] };
      }
    >(),
    proofs: [] as ProofRpc[],
    operatorRpc: undefined as ProofRpc | undefined,
    journalFails: false,
    onValidCheck: undefined as undefined | (() => void),
  };
  return w;
}
type World = Awaited<ReturnType<typeof world>>;

function deps(w: World, store: PurchaseStore): PurchaseDeps {
  return {
    store,
    template: w.factory.template,
    now: () => w.now,
    wait: async () => {},
    priceOf: async () => w.price,
    alert: (event) => {
      w.alerts.push(event);
    },
    journal: (line) => {
      if (w.journalFails) throw new Error("ENOSPC");
      w.journal.push(line);
    },
    cc: {
      async generatePack(player) {
        w.generateCalls++;
        if (w.generate) return w.generate(player);
        return { status: 200, body: await w.factory.build(player as never) };
      },
      async submit(signed) {
        w.submits.push(signed);
        if (w.submit) return w.submit(signed);
        return {
          status: 200,
          body: { success: true, signature: "set-by-test", confirmationStatus: "finalized" },
        };
      },
      async openPack(memo) {
        w.opens.push(memo);
        if (w.open) return w.open(memo);
        return { status: 200, body: { success: true, code: "WAITING_FOR_WEBHOOK", memo } };
      },
      async packStatus(memo) {
        return { status: 200, body: { memo, pack: null } };
      },
    },
    chain: {
      async blockhashValid(blockhash) {
        w.onValidCheck?.();
        return { valid: w.validHashes ? w.validHashes.has(blockhash) : true, slot: w.contextSlot };
      },
      async statuses(signatures) {
        w.statusCalls.push(signatures);
        if (w.statusDown) return undefined;
        return { contextSlot: ++w.contextSlot, values: signatures.map((s) => w.statuses.get(s) ?? null) };
      },
      async send(signed) {
        w.sent.push(signed);
      },
      async lookupTables(addresses) {
        if (w.tablesDown) throw new Error("rpc down");
        return Object.fromEntries(
          addresses.flatMap((a) => (w.tables.has(a) ? [[a, w.tables.get(a) ?? []]] : [])),
        );
      },
      async transaction(signature) {
        return w.transactions.get(signature) ?? null;
      },
      async rawTransaction(signature) {
        return w.raw.get(signature) ?? null;
      },
      proofRpcs: () => w.proofs,
      proofRpcFor: () => w.operatorRpc as ProofRpc,
    },
  };
}

let dir: string;
let store: PurchaseStore;
let w: World;
let service: PurchaseService;
let ana: KeyPairSigner;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "settle-"));
  store = openPurchaseStore({ file: join(dir, "p.sqlite"), network: "devnet" });
  w = await world();
  service = createPurchaseService(deps(w, store));
  ana = await newPlayer();
});
afterEach(() => {
  vi.restoreAllMocks();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

let taps = 0;
const reserve = (player: KeyPairSigner = ana, holder = "phone", extra: Record<string, unknown> = {}) =>
  service.reserve({
    playerAddress: player.address,
    packType: "onepiece_50",
    price: 50_000_000,
    network: "devnet",
    attempt: `tap-${++taps}`,
    holder,
    ...extra,
  });

async function reserved(player: KeyPairSigner = ana, holder = "phone") {
  const r = await reserve(player, holder);
  if (r.status !== 200) throw new Error(`reserve gave ${r.status} ${JSON.stringify(r.body)}`);
  const body = r.body as { transaction: string; purchase: { id: string } };
  return { id: body.purchase.id, transaction: body.transaction };
}

async function paidFor(player: KeyPairSigner = ana, holder = "phone") {
  const r = await reserved(player, holder);
  const signed = await signAs(player, r.transaction);
  const s = await service.submit({ signedTransaction: signed, network: "devnet" });
  if (s.status !== 202) throw new Error(`submit gave ${s.status} ${JSON.stringify(s.body)}`);
  const p = store.get(r.id);
  if (!p?.signature || !p.memo) throw new Error("no purchase");
  return { id: r.id, signed, signature: p.signature, memo: p.memo, wallet: p.wallet };
}

const lands = (signature: string, status: Status["status"] = "finalized", err = false) =>
  w.statuses.set(signature, { status, err, slot: 4990 });

function delivers(
  p: { memo: string; wallet: string },
  card = CARD_1,
  send = `send-${card}`,
  at: Status["status"] = "finalized",
) {
  w.open = async () => ({ status: 200, body: openAnswer(card, send) });
  w.transactions.set(
    send,
    sendTransaction({ memo: p.memo, card, wallet: p.wallet, feePayer: w.factory.feePayer }),
  );
  w.statuses.set(send, { status: at, err: false, slot: 4995 });
  return { card, send };
}

const view = (id: string) => service.view(store.get(id) as never);
const tickAll = async () => {
  await service.tickForward();
  await service.tickChain();
  await service.tickOpen();
  await service.tickChain();
};

describe("a purchase from tap to Card, with the tab closed", () => {
  it("reserves, accepts, forwards, sees the payment, opens the pack and delivers the Card", async () => {
    const r = await reserved();
    expect(w.generateCalls).toBe(1);
    expect(store.get(r.id)).toMatchObject({ hold: "live", payment: "unsigned", amount: 50_000_000 });

    const signed = await signAs(ana, r.transaction);
    const s = await service.submit({ signedTransaction: signed, network: "devnet" });
    expect(s.status).toBe(202);
    expect(view(r.id)).toMatchObject({
      payment: "accepted",
      locksWallet: true,
      chain: { seen: "none", error: false },
    });
    expect(w.submits).toEqual([]);
    expect(w.journal.length).toBe(1);
    expect(w.journal[0]).toContain(store.get(r.id)?.signature);

    const p = store.get(r.id) as { signature: string; memo: string; wallet: string };
    w.submit = async () => ({ status: 200, body: { success: true, signature: p.signature } });
    await service.tickForward();
    expect(w.submits).toEqual([signed]);
    expect(w.sent).toEqual([signed]);
    expect(store.get(r.id)?.forwardDone).toBe(true);

    lands(p.signature, "confirmed");
    await service.tickChain();
    expect(view(r.id)).toMatchObject({ payment: "accepted", chain: { seen: "confirmed", error: false } });

    lands(p.signature);
    const { card } = delivers(p, CARD_1, "send-1", "confirmed");
    await service.tickChain();
    expect(view(r.id)).toMatchObject({ payment: "paid", locksWallet: true });
    await service.tickOpen();
    expect(w.opens).toEqual([p.memo]);
    expect(view(r.id)).toMatchObject({ card: { address: card, final: false }, locksWallet: true });

    w.statuses.set("send-1", { status: "finalized", err: false, slot: 4995 });
    await service.tickChain();
    expect(view(r.id)).toMatchObject({
      payment: "paid",
      locksWallet: false,
      card: { address: card, name: "2024 #013 Portgas D. Ace PSA 9 J", final: true, deliveredSlot: 2000 },
    });
    expect(w.alerts).toEqual([]);
  });

  it("finishes a purchase after a restart with no browser: a new service on the same file forwards and opens", async () => {
    const p = await paidFor();
    expect(w.submits).toEqual([]);
    const again = createPurchaseService(deps(w, store));
    w.submit = async () => ({ status: 200, body: { success: true, signature: p.signature } });
    lands(p.signature);
    delivers(p);
    await again.tickForward();
    await again.tickChain();
    await again.tickOpen();
    await again.tickChain();
    expect(w.submits).toEqual([p.signed]);
    expect(store.get(p.id)).toMatchObject({ payment: "paid", card: "delivered" });
  });
});

describe("reserving", () => {
  it("refuses a second tab of the same browser before Collector Crypt is asked", async () => {
    await reserved();
    const second = await reserve();
    expect(second).toMatchObject({ status: 409, body: { code: "HOLD_OPEN" } });
    expect(w.generateCalls).toBe(1);
  });

  it("refuses a price that is not the one the page showed, and another network", async () => {
    expect(await reserve(ana, "phone", { price: 25_000_000 })).toMatchObject({
      status: 409,
      body: { code: "PRICE_CHANGED" },
    });
    expect(await reserve(ana, "phone", { network: "mainnet" })).toMatchObject({ status: 400 });
    expect(await reserve(ana, "phone", { playerAddress: "not-an-address" })).toMatchObject({ status: 400 });
    expect(w.generateCalls).toBe(0);
  });

  it("passes Collector Crypt's refusal on unchanged and frees the Hold", async () => {
    w.generate = async () => ({
      status: 500,
      body: { error: "Internal server error", details: "Machine is empty" },
    });
    const r = await reserve();
    expect(r).toEqual({ status: 500, body: { error: "Internal server error", details: "Machine is empty" } });
    w.generate = undefined;
    expect((await reserve()).status).toBe(200);
  });

  it("hands out nothing when the transaction is not a pack payment, and raises an alert", async () => {
    w.generate = async (player) => ({
      status: 200,
      body: await w.factory.build(player as never, { amount: 60_000_000n }),
    });
    const r = await reserve();
    expect(r.status).toBe(502);
    expect(JSON.stringify(r.body)).not.toContain('transaction":');
    expect(w.alerts).toContain("pack-template");
    w.generate = undefined;
    expect((await reserve()).status).toBe(200);
  });

  it("hands out nothing when the blockhash is not seen valid", async () => {
    w.validHashes = new Set();
    expect((await reserve()).status).toBe(503);
    w.validHashes = undefined;
    expect((await reserve()).status).toBe(200);
  });

  it.each([85_000, 125_000])("replaces an expired reservation after %i ms", async (elapsed) => {
    const input = {
      playerAddress: ana.address,
      packType: "onepiece_50",
      price: 50_000_000,
      network: "devnet",
      attempt: "before",
      holder: "phone",
    };
    const first = await service.reserve(input);
    expect(first.status).toBe(200);
    w.now += elapsed;
    w.validHashes = new Set();
    expect(await service.reserve(input)).toMatchObject({
      status: 409,
      body: { code: "RESERVATION_EXPIRED" },
    });
    w.validHashes = undefined;
    const fresh = await service.reserve({ ...input, attempt: "after" });
    expect(fresh.status).toBe(200);
    expect((fresh.body as { transaction: string }).transaction).not.toBe(
      (first.body as { transaction: string }).transaction,
    );
    expect(w.generateCalls).toBe(2);
  });

  it("replays the stored transaction on an RPC error and checks again at submit", async () => {
    const tap = { attempt: "lost-response" };
    const first = await reserve(ana, "phone", tap);
    const { transaction } = first.body as { transaction: string };
    w.onValidCheck = () => {
      throw Error("RPC unavailable");
    };
    expect(await reserve(ana, "phone", tap)).toMatchObject({
      status: 200,
      replayed: true,
      body: { transaction },
    });
    expect(w.generateCalls).toBe(1);
    w.onValidCheck = undefined;
    w.validHashes = new Set();
    expect(
      await service.submit({ signedTransaction: await signAs(ana, transaction), network: "devnet" }),
    ).toMatchObject({ status: 409, body: { code: "EXPIRED_BYTES" } });
  });

  it.each([85_000, 125_000])(
    "honours a late payment once after refreshing a hold at %i ms",
    async (elapsed) => {
      const tap = { attempt: "original" };
      const first = await reserve(ana, "phone", tap);
      const { purchase } = first.body as { purchase: { id: string } };
      const old = store.get(purchase.id);
      if (!old?.signature || !old.memo) throw Error("Missing original transaction");
      w.now += elapsed;
      w.validHashes = new Set();
      expect(await reserve(ana, "phone", tap)).toMatchObject({
        status: 409,
        body: { code: "RESERVATION_EXPIRED" },
      });
      w.validHashes = undefined;
      const fresh = await reserved(ana, "phone");
      const signed = await signAs(ana, fresh.transaction);
      lands(old.signature);
      delivers({ ...old, memo: old.memo });
      await service.tickChain();
      expect(store.get(old.id)?.payment).toBe("paid");
      expect(store.get(fresh.id)?.hold).toBe("superseded");
      expect(await service.submit({ signedTransaction: signed, network: "devnet" })).toMatchObject({
        status: 409,
        body: { code: "HOLD_OVER" },
      });
      await tickAll();
      await tickAll();
      expect(view(old.id)).toMatchObject({ payment: "paid", card: { address: CARD_1, final: true } });
      expect(w.opens).toEqual([old.memo]);
      expect(w.submits).toEqual([]);
      expect(w.sent).toEqual([]);
    },
  );

  it("returns the same transaction for a retry of the same tap, without a second pack upstream", async () => {
    const first = await service.reserve({
      playerAddress: ana.address,
      packType: "onepiece_50",
      price: 50_000_000,
      network: "devnet",
      attempt: "same-tap",
      holder: "phone",
    });
    const again = await service.reserve({
      playerAddress: ana.address,
      packType: "onepiece_50",
      price: 50_000_000,
      network: "devnet",
      attempt: "same-tap",
      holder: "phone",
    });
    expect(again.status).toBe(200);
    expect((again.body as { transaction: string }).transaction).toBe(
      (first.body as { transaction: string }).transaction,
    );
    expect(w.generateCalls).toBe(1);
  });
});

describe("a pack paid with a Loan", () => {
  const CARD_A = "6HWLnRR8m5Ce3oZ9oAL2eMkdz8nrZEhDFoGJjNxqEvDU";

  it("keeps the Loan that paid for it in the purchase record, and shows it with the purchase", async () => {
    const r = await reserve(ana, "phone", { fundedBy: { card: CARD_A, loanNumber: "3" } });
    expect(r.status).toBe(200);
    const id = (r.body as { purchase: { id: string } }).purchase.id;
    expect(view(id).fundedBy).toEqual({ card: CARD_A, loanNumber: "3" });
    const signed = await signAs(ana, (r.body as { transaction: string }).transaction);
    await service.submit({ signedTransaction: signed, network: "devnet" });
    expect(service.list(ana.address, undefined).purchases[0]).toMatchObject({
      fundedBy: { card: CARD_A, loanNumber: "3" },
    });
  });

  it("refuses a link that does not name a Card and a Loan number, before Collector Crypt is asked", async () => {
    for (const fundedBy of [{ card: "nope", loanNumber: "3" }, { card: CARD_A, loanNumber: "-1" }, "x"]) {
      expect(await reserve(ana, "phone", { fundedBy })).toMatchObject({ status: 400 });
    }
    expect(w.generateCalls).toBe(0);
  });
});

describe("submitting", () => {
  it("answers a replay with the truth in every state, and never forwards twice by itself", async () => {
    const p = await paidFor();
    expect(await service.submit({ signedTransaction: p.signed, network: "devnet" })).toMatchObject({
      status: 200,
      body: { purchase: { payment: "accepted" } },
    });
    lands(p.signature);
    await service.tickChain();
    expect(await service.submit({ signedTransaction: p.signed, network: "devnet" })).toMatchObject({
      status: 200,
      body: { purchase: { payment: "paid" } },
    });
  });

  it("refuses bytes this server never issued, and bytes for another network", async () => {
    const other = await packFactory();
    const stray = await signAs(ana, (await other.build(ana.address)).transaction);
    expect(await service.submit({ signedTransaction: stray, network: "devnet" })).toMatchObject({
      status: 400,
      body: { code: "UNKNOWN_TRANSACTION" },
    });
    expect(await service.submit({ signedTransaction: stray, network: "mainnet" })).toMatchObject({
      status: 400,
    });
    expect(await service.submit({ signedTransaction: "not base64 at all", network: "devnet" })).toMatchObject(
      { status: 400 },
    );
    expect(w.submits).toEqual([]);
    expect(w.sent).toEqual([]);
  });

  it("refuses a pack the Player has not signed, and one signed by someone else", async () => {
    const r = await reserved();
    expect(await service.submit({ signedTransaction: r.transaction, network: "devnet" })).toMatchObject({
      status: 409,
      body: { code: "BAD_SIGNATURE", retry: false },
    });
    expect(store.get(r.id)?.payment).toBe("unsigned");
  });

  it("refuses after a cancel and after the Hold lapsed, and says only that Kasor did not send it", async () => {
    const a = await reserved();
    const signedA = await signAs(ana, a.transaction);
    expect(service.cancel({ id: a.id, holder: "laptop", network: "devnet" }).status).toBe(403);
    expect(service.cancel({ id: a.id, holder: "phone", network: "devnet" }).status).toBe(200);
    expect(await service.submit({ signedTransaction: signedA, network: "devnet" })).toMatchObject({
      status: 409,
      body: { code: "HOLD_OVER", retry: false },
    });
    const b = await reserved();
    const signedB = await signAs(ana, b.transaction);
    w.now += HOLD_MS + 1;
    expect(await service.submit({ signedTransaction: signedB, network: "devnet" })).toMatchObject({
      status: 409,
      body: { code: "HOLD_OVER" },
    });
    expect(w.submits).toEqual([]);
  });

  it("second device: approving after the first Card was delivered pays nothing", async () => {
    const laptop = await reserved(ana, "laptop");
    const phone = await paidFor(ana, "phone");
    lands(phone.signature);
    delivers(phone);
    await tickAll();
    expect(store.get(phone.id)).toMatchObject({ card: "delivered", locksWallet: false });

    const late = await signAs(ana, laptop.transaction);
    expect(await service.submit({ signedTransaction: late, network: "devnet" })).toMatchObject({
      status: 409,
      body: { code: "HOLD_OVER", retry: false },
    });
    expect(w.submits).not.toContain(late);
    expect(w.sent).not.toContain(late);
  });

  it("does not let dead bytes from one device end a live Hold on another", async () => {
    const phone = await reserved(ana, "phone");
    const laptop = await reserved(ana, "laptop");
    const phoneHash = store.get(phone.id)?.blockhash as string;
    const laptopHash = store.get(laptop.id)?.blockhash as string;
    w.validHashes = new Set([laptopHash]);
    expect(
      await service.submit({ signedTransaction: await signAs(ana, phone.transaction), network: "devnet" }),
    ).toMatchObject({ status: 409, body: { code: "EXPIRED_BYTES", retry: false } });
    expect(store.get(laptop.id)?.hold).toBe("live");
    expect(phoneHash).not.toBe(laptopHash);
    expect(
      (await service.submit({ signedTransaction: await signAs(ana, laptop.transaction), network: "devnet" }))
        .status,
    ).toBe(202);
  });
});

describe("forwarding", () => {
  it("keeps trying after a 429 and a stall, and is done only when Collector Crypt names this payment", async () => {
    const p = await paidFor();
    w.submit = async () => ({ status: 429, body: {}, retryAfterMs: 4000 });
    await service.tickForward();
    expect(store.get(p.id)).toMatchObject({
      forwardDone: false,
      forwardAttempts: 1,
      forwardNextAt: T0 + 4000,
    });
    await service.tickForward();
    expect(w.submits.length).toBe(1);

    w.now = T0 + 4000;
    w.submit = async () => Promise.reject(new Error("socket hang up"));
    await service.tickForward();
    expect(store.get(p.id)).toMatchObject({ forwardDone: false, forwardAttempts: 2 });

    w.now = T0 + 20_000;
    w.submit = async () => ({ status: 200, body: { success: true, signature: "someone-elses-signature" } });
    await service.tickForward();
    expect(store.get(p.id)?.forwardDone).toBe(false);
    expect(w.alerts).toContain("forward-other-signature");

    w.now = T0 + 40_000;
    w.submit = async () => ({ status: 200, body: { success: true, signature: p.signature } });
    await service.tickForward();
    expect(store.get(p.id)?.forwardDone).toBe(true);
    expect(new Set(w.submits)).toEqual(new Set([p.signed]));
  });

  it("stops by itself after the last attempt, and when the Payment is final", async () => {
    const p = await paidFor();
    w.submit = async () => ({ status: 503, body: {} });
    for (let i = 0; i < 12; i++) {
      w.now += 61_000;
      await service.tickForward();
    }
    expect(store.get(p.id)?.forwardDone).toBe(true);
    expect(w.submits.length).toBe(7);

    const ben = await newPlayer();
    const q = await paidFor(ben, "ben-phone");
    lands(q.signature);
    await service.tickChain();
    const before = w.submits.length;
    await service.tickForward();
    expect(w.submits.length).toBe(before);
  });
});

describe("reading the chain", () => {
  it("opens a pack whose payment landed without passing through us", async () => {
    const r = await reserved();
    const p = store.get(r.id) as { signature: string; memo: string; wallet: string };
    service.cancel({ id: r.id, holder: "phone", network: "devnet" });
    lands(p.signature);
    delivers(p);
    await service.tickChain();
    expect(store.get(r.id)).toMatchObject({ payment: "paid", locksWallet: false });
    await service.tickOpen();
    await service.tickChain();
    expect(store.get(r.id)?.card).toBe("delivered");
    expect(view(r.id)).toMatchObject({ signature: p.signature });
  });

  it("calls a finalized error failed, releases Rip, and keeps a provisional error provisional", async () => {
    const p = await paidFor();
    lands(p.signature, "confirmed", true);
    await service.tickChain();
    expect(view(p.id)).toMatchObject({
      payment: "accepted",
      locksWallet: true,
      chain: { seen: "confirmed", error: true },
    });
    lands(p.signature, "finalized", true);
    await service.tickChain();
    expect(view(p.id)).toMatchObject({ payment: "failed", locksWallet: false });
    expect((await reserve()).status).toBe(200);
  });

  it("reads every payment in flight on every tick, in pages of 256, before any idle one", async () => {
    const players = await Promise.all(Array.from({ length: 3 }, () => newPlayer()));
    const flying: string[] = [];
    for (const [i, player] of players.entries()) flying.push((await paidFor(player, `h-${i}`)).signature);
    await reserved(await newPlayer(), "idle");
    w.statusCalls.length = 0;
    await service.tickChain();
    expect(w.statusCalls[0]).toEqual(flying);
    expect(w.statusCalls.every((page) => page.length <= 256)).toBe(true);
    expect(w.statusCalls.flat().length).toBe(4);
  });

  it("opens a paid pack even while the RPC is down", async () => {
    const p = await paidFor();
    w.statusDown = true;
    delivers(p);
    await service.tickChain();
    await service.tickOpen();
    expect(w.opens).toEqual([]);
    w.now += 5000;
    await service.tickOpen();
    expect(w.opens).toEqual([p.memo]);
    expect(store.get(p.id)?.card).toBe("candidate");
  });
});

describe("opening", () => {
  it("keeps asking while Collector Crypt waits for its webhook, at the cadence, one call at a time", async () => {
    const p = await paidFor();
    lands(p.signature);
    await service.tickChain();
    await service.tickOpen();
    await service.tickOpen();
    expect(w.opens.length).toBe(1);
    w.now += 1500;
    await service.tickOpen();
    expect(w.opens.length).toBe(2);
    w.now += 11 * 60_000;
    await service.tickOpen();
    w.now += 5000;
    await service.tickOpen();
    expect(w.opens.length).toBe(3);
  });

  it("does not believe a malformed answer: nothing is stored and the pack is asked for again", async () => {
    const p = await paidFor();
    lands(p.signature);
    await service.tickChain();
    w.open = async () => ({
      status: 200,
      body: {
        success: false,
        nft_address: "unavailable",
        nftWon: { content: { metadata: { name: "A Card" } } },
      },
    });
    await service.tickOpen();
    expect(store.get(p.id)).toMatchObject({ card: "none", payment: "paid" });
    expect(w.alerts).toContain("open-answer");
    delivers(p);
    w.now += 1500;
    await service.tickOpen();
    expect(store.get(p.id)?.card).toBe("candidate");
  });

  it("does not believe a well-formed answer that names another Purchase's delivery", async () => {
    const p = await paidFor();
    const ben = await newPlayer();
    const q = await paidFor(ben, "ben-phone");
    lands(p.signature);
    lands(q.signature);
    await service.tickChain();
    w.transactions.set(
      "send-ben",
      sendTransaction({ memo: q.memo, card: CARD_3, wallet: q.wallet, feePayer: w.factory.feePayer }),
    );
    w.statuses.set("send-ben", { status: "finalized", err: false, slot: 4995 });
    w.open = async () => ({ status: 200, body: openAnswer(CARD_3, "send-ben") });
    await service.tickOpen();
    expect(store.get(p.id)).toMatchObject({ card: "none" });
    expect(store.get(q.id)).toMatchObject({ card: "candidate", cardAddress: CARD_3 });
    expect(w.alerts).toContain("delivery-mismatch");
  });

  it("withdraws a candidate whose delivery left the chain and asks again", async () => {
    const p = await paidFor();
    lands(p.signature);
    delivers(p, CARD_1, "send-1", "confirmed");
    await tickAll();
    expect(store.get(p.id)?.card).toBe("candidate");
    w.statuses.delete("send-1");
    w.transactions.delete("send-1");
    w.now += 61_000;
    await service.tickChain();
    expect(store.get(p.id)).toMatchObject({ card: "none", payment: "paid" });
    delivers(p, CARD_1, "send-2");
    await service.tickOpen();
    await service.tickChain();
    expect(store.get(p.id)).toMatchObject({ card: "delivered", openSignature: "send-2" });
  });

  it("waits 30 s before asking again after a call it never heard back from", async () => {
    const p = await paidFor();
    lands(p.signature);
    await service.tickChain();
    w.open = async () => Promise.reject(new Error("timeout"));
    await service.tickOpen();
    expect(store.get(p.id)?.openInflightAt).toBe(w.now);
    delivers(p);
    w.now += 29_000;
    await service.tickOpen();
    expect(w.opens.length).toBe(1);
    w.now += 1000;
    await service.tickOpen();
    expect(w.opens.length).toBe(2);
    expect(store.get(p.id)).toMatchObject({ card: "candidate", openInflightAt: null });
  });

  it("stops automatic opening and alerts when a repeat names a different Card", async () => {
    const p = await paidFor();
    lands(p.signature);
    delivers(p, CARD_1, "send-1", "confirmed");
    await tickAll();
    delivers(p, CARD_2, "send-2", "confirmed");
    w.now += 61_000;
    await service.tickOpen();
    expect(store.get(p.id)).toMatchObject({ cardAddress: CARD_1, openHold: "different-card" });
    expect(w.alerts).toContain("different-card");
  });

  it("marks a paid pack nobody opened overdue: Rip comes back for other Packs only, the payment stays listed", async () => {
    const p = await paidFor();
    lands(p.signature);
    await service.tickChain();
    w.now = T0 + OVERDUE_MS + 1000;
    await service.tickHousekeeping();
    expect(view(p.id)).toMatchObject({ payment: "paid", overdue: true, locksWallet: false });
    expect(service.list(p.wallet, undefined).purchases.map((x) => x.id)).toEqual([p.id]);
    expect(await reserve()).toMatchObject({
      status: 409,
      body: { code: "PURCHASE_OPEN", purchase: { id: p.id } },
    });
    expect((await reserve(ana, "phone", { packType: "pokemon_50" })).status).toBe(200);
  });
});

describe("a paid Pack whose opening fails", () => {
  /** Collector Crypt's answer when the machine has no Card to cover the Pack: nothing is drawn, the Pack stays unopened. */
  const notCovered = async () => ({
    status: 409,
    body: {
      error: "This machine is out of cards right now. Your pack was not opened and will be refunded.",
      code: "PACK_NOT_COVERED",
    },
  });
  /** Their docs: refunded from 2 h 10 min after the Pack was made, on the next hourly run. */
  const REFUND_BY = T0 + (2 * 60 + 10 + 60) * 60_000;

  it("keeps asking through five failures, then delivers the Card once", async () => {
    const p = await paidFor();
    lands(p.signature);
    await service.tickChain();
    const failures = [
      async () => Promise.reject(new Error("socket hang up")),
      async () => ({ status: 502, body: { error: "Bad gateway" } }),
      async () => ({ status: 429, body: { error: "Too many requests" }, retryAfterMs: 2000 }),
      notCovered,
      notCovered,
    ];
    for (const fail of failures) {
      w.open = fail;
      const asked = w.opens.length;
      for (let i = 0; i < 20 && w.opens.length === asked; i++) {
        w.now += 15_000;
        await service.tickOpen();
      }
      expect(w.opens.length).toBe(asked + 1);
      expect(store.get(p.id)).toMatchObject({ payment: "paid", card: "none" });
    }
    expect(view(p.id)).toMatchObject({ stuck: { kind: "not-covered", refundBy: REFUND_BY } });

    delivers(p);
    for (let i = 0; i < 20 && store.get(p.id)?.card !== "delivered"; i++) {
      w.now += 15_000;
      await tickAll();
    }
    expect(view(p.id)).toMatchObject({ payment: "paid", card: { address: CARD_1, final: true } });
    expect(view(p.id).stuck).toBeUndefined();
    const delivered = store.events(p.id).filter((e) => e.cause === "delivered");
    expect(delivered.length).toBe(1);
    expect(w.alerts).not.toContain("open-answer");
  });

  it("tells a person once per Pack that its machine is out of cards, across a restart", async () => {
    const p = await paidFor();
    lands(p.signature);
    await service.tickChain();
    w.open = notCovered;
    await service.tickOpen();
    await service.tickHousekeeping();
    w.now += 60_000;
    await service.tickOpen();
    await service.tickHousekeeping();
    const again = createPurchaseService(deps(w, store));
    w.now += 60_000;
    await again.tickOpen();
    await again.tickHousekeeping();
    expect(w.alerts.filter((a) => a === "pack-not-covered").length).toBe(1);
  });
});

describe("what the buyer of a stuck Pack is told", () => {
  const outOfCards = async () => ({ status: 409, body: { error: "out of cards", code: "PACK_NOT_COVERED" } });

  it("says it was not opened in time as soon as its two hours are over, before it is marked overdue", async () => {
    const p = await paidFor();
    lands(p.signature);
    await service.tickChain();
    w.open = outOfCards;
    await service.tickOpen();
    w.now = T0 + 2 * 3_600_000 + 60_000;
    expect(view(p.id).stuck).toMatchObject({ kind: "not-opened" });
  });

  it("names the refund once it is recorded", async () => {
    const p = await paidFor();
    lands(p.signature);
    await service.tickChain();
    w.now = T0 + OVERDUE_MS + 1000;
    await service.tickHousekeeping();
    store.resolve(p.id, { kind: "refunded", signature: "refund-sig", note: "the vault refunded it" }, w.now);
    expect(view(p.id).stuck).toEqual({ kind: "refunded", refund: "refund-sig" });
  });

  it("stops saying the machine is out of Cards once an answer names a Card", async () => {
    const p = await paidFor();
    lands(p.signature);
    await service.tickChain();
    w.open = outOfCards;
    await service.tickOpen();
    w.open = async () => ({ status: 200, body: openAnswer(CARD_1, "send-unseen") });
    w.now += 60_000;
    await service.tickOpen();
    expect(store.get(p.id)?.card).toBe("none");
    expect(view(p.id).stuck).toBeUndefined();
  });

  it("stops saying the machine is out of Cards when the Card it names fails the delivery check", async () => {
    const p = await paidFor();
    const ben = await newPlayer();
    const q = await paidFor(ben, "ben-phone");
    lands(p.signature);
    await service.tickChain();
    w.open = outOfCards;
    await service.tickOpen();
    expect(view(p.id).stuck?.kind).toBe("not-covered");
    w.transactions.set(
      "send-ben",
      sendTransaction({ memo: q.memo, card: CARD_3, wallet: q.wallet, feePayer: w.factory.feePayer }),
    );
    w.open = async () => ({ status: 200, body: openAnswer(CARD_3, "send-ben") });
    w.now += 60_000;
    await service.tickOpen();
    expect(w.alerts).toContain("delivery-mismatch");
    expect(view(p.id).stuck).toBeUndefined();
  });
});

describe("a buyer who comes back to a paid Pack that has not opened", () => {
  it("sees the same state from another device, and cannot pay for that Pack again", async () => {
    const p = await paidFor(ana, "phone");
    lands(p.signature);
    await service.tickChain();
    w.open = async () => ({ status: 409, body: { error: "out of cards", code: "PACK_NOT_COVERED" } });
    await service.tickOpen();
    const stuck = { kind: "not-covered", tryUntil: T0 + 2 * 3_600_000, refundBy: T0 + 190 * 60_000 };

    const [listed] = service.list(ana.address, undefined).purchases;
    expect(listed).toMatchObject({ id: p.id, payment: "paid", signature: p.signature, stuck });
    expect(service.byId(p.id)?.purchase).toMatchObject({ stuck });

    const fromLaptop = await reserve(ana, "laptop");
    expect(fromLaptop).toMatchObject({
      status: 409,
      body: { code: "PURCHASE_OPEN", purchase: { id: p.id, stuck } },
    });
    const replay = await service.submit({ signedTransaction: p.signed, network: "devnet" });
    expect(replay).toMatchObject({ status: 200, body: { purchase: { id: p.id, payment: "paid" } } });
    expect(w.journal.length).toBe(1);

    w.now = T0 + OVERDUE_MS + 1000;
    await service.tickHousekeeping();
    expect(service.list(ana.address, undefined).purchases[0]).toMatchObject({
      id: p.id,
      stuck: { kind: "not-opened", refundBy: T0 + 190 * 60_000 },
    });
    const late = await service.submit({ signedTransaction: p.signed, network: "devnet" });
    expect(late).toMatchObject({ status: 200, body: { purchase: { id: p.id, payment: "paid" } } });
    expect(w.journal.length).toBe(1);
  });
});

describe("a paid Pack still unopened after ten minutes", () => {
  it("is told to a person once, even when the server restarts", async () => {
    const p = await paidFor();
    lands(p.signature);
    await service.tickChain();
    w.now = T0 + 11 * 60_000;
    await service.tickHousekeeping();
    const again = createPurchaseService(deps(w, store));
    w.now += 60_000;
    await again.tickHousekeeping();
    await again.tickHousekeeping();
    expect(w.alerts.filter((a) => a === "paid-unopened").length).toBe(1);
  });
});

describe("a paid pack Collector Crypt no longer knows (E5b)", () => {
  const forgotten = async () => ({ status: 400, body: { error: "No spin transaction found for memo" } });

  it("stops asking once the pack is overdue and Collector Crypt answers that the memo does not exist, and alerts once", async () => {
    const p = await paidFor();
    lands(p.signature);
    await service.tickChain();
    w.open = forgotten;
    w.now = T0 + OVERDUE_MS + 1000;
    await service.tickHousekeeping();
    await service.tickOpen();
    expect(store.get(p.id)).toMatchObject({
      payment: "paid",
      card: "none",
      openHold: "pack-closed-upstream",
    });
    expect(w.alerts.filter((a) => a === "pack-closed").length).toBe(1);
    const asked = w.opens.length;
    w.now += 3_600_000;
    await service.tickOpen();
    expect(w.opens.length).toBe(asked);
    expect(view(p.id)).toMatchObject({ payment: "paid", overdue: true, locksWallet: false });
  });

  it("keeps asking when the same answer comes before the pack is overdue: it is not a verdict then", async () => {
    const p = await paidFor();
    lands(p.signature);
    await service.tickChain();
    w.open = forgotten;
    await service.tickOpen();
    expect(store.get(p.id)?.openHold).toBeNull();
    w.now += 1500;
    await service.tickOpen();
    expect(w.opens.length).toBe(2);
  });
});

describe("a paid pack that stays unopened", () => {
  it("tells a person after 10 minutes, and again 30 minutes before Collector Crypt's two hours end", async () => {
    const p = await paidFor();
    lands(p.signature);
    await service.tickChain();
    w.now = T0 + 9 * 60_000;
    await service.tickHousekeeping();
    expect(w.alerts).not.toContain("paid-unopened");
    w.now = T0 + 11 * 60_000;
    await service.tickHousekeeping();
    await service.tickHousekeeping();
    expect(w.alerts.filter((a) => a === "paid-unopened").length).toBe(1);
    w.now = T0 + 89 * 60_000;
    await service.tickHousekeeping();
    expect(w.alerts).not.toContain("paid-unopened-urgent");
    w.now = T0 + 91 * 60_000;
    await service.tickHousekeeping();
    await service.tickHousekeeping();
    expect(w.alerts.filter((a) => a === "paid-unopened-urgent").length).toBe(1);
    expect(store.get(p.id)).toMatchObject({ payment: "paid", locksWallet: true });
  });
});

describe("a flood of reservations", () => {
  it("tells a person once a day when far more purchases were started than this app sells", async () => {
    const flooded = createPurchaseService({ ...deps(w, store), reservationsADayAlert: 2 });
    for (let i = 0; i < 3; i++) await reserved(await newPlayer(), `flood-${i}`);
    await flooded.tickHousekeeping();
    await flooded.tickHousekeeping();
    expect(w.alerts.filter((a) => a === "many-reservations").length).toBe(1);
    await service.tickHousekeeping();
    expect(w.alerts.filter((a) => a === "many-reservations").length).toBe(1);
  });
});

describe("a payment that never lands", () => {
  const range = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i);
  function provider(host: string, blockhash: string, extra: Partial<ProofRpc> = {}): ProofRpc {
    const blocks = new Map<number, Block>();
    let previous: Block | undefined;
    for (const [i, slot] of range(5000, 200).entries()) {
      const block: Block = {
        slot,
        blockhash: slot === 5001 ? blockhash : `hash-${slot}`,
        previousBlockhash: previous?.blockhash ?? "genesis",
        parentSlot: previous?.slot ?? slot - 1,
        blockHeight: 9000 + i,
        signatures: [`other-${slot}`],
      };
      blocks.set(slot, block);
      previous = block;
    }
    return {
      host,
      finalizedSlot: async () => 5199,
      blocks: async (from, to) => [...blocks.keys()].filter((s) => s >= from && s <= to),
      block: async (slot) => blocks.get(slot),
      ...extra,
    };
  }

  it.each(["automatic", "manual"])("waits for the silent second provider before %s expiry", async (mode) => {
    const p = await paidFor();
    const hash = store.get(p.id)?.blockhash as string;
    const genesisHash = async () => "cluster";
    const offline = async (): Promise<never> => {
      throw new Error("offline");
    };
    w.proofs = [
      provider("first", hash, { genesisHash }),
      { host: "second", genesisHash: offline, finalizedSlot: offline, blocks: offline, block: offline },
    ];
    const settings = deps(w, store);
    const rpcUrl = "https://a.example";
    settings.chain.proofRpcFor = (url) => w.proofs[url === rpcUrl ? 0 : 1];
    const prover = createPurchaseService({ ...settings, genesisHash: "cluster" });
    await prover.tickOrigin();
    w.now += 151_000;
    for (let attempt = 0; attempt < 3; attempt++) {
      const back = attempt === 2;
      if (back) w.proofs[1] = provider("second", hash, { genesisHash });
      if (mode === "automatic") await prover.tickProof();
      else {
        const result = await prover.command({
          id: `prove-${attempt}`,
          action: "prove",
          purchase: p.id,
          rpcUrl,
          rpcUrl2: "https://b.example",
        });
        expect(result.ok).toBe(back);
      }
      expect(view(p.id)).toMatchObject({ payment: back ? "expired" : "accepted", locksWallet: !back });
      w.now = Math.max(w.now + 30_000, store.get(p.id)?.proofNextAt ?? 0);
    }
  });

  it("is called expired only when two providers complete the proof, and then Rip comes back", async () => {
    const p = await paidFor();
    const blockhash = store.get(p.id)?.blockhash as string;
    w.proofs = [
      provider("first", blockhash),
      provider("second", blockhash, { blocks: async () => Promise.reject(new Error("429")) }),
    ];
    await service.tickOrigin();
    expect(store.get(p.id)?.originSlot).toBe(5001);
    expect(store.get(p.id)?.payment).toBe("accepted");

    w.now += 151_000;
    await service.tickProof();
    expect(view(p.id)).toMatchObject({ payment: "accepted", locksWallet: true });

    w.proofs = [provider("first", blockhash), provider("second", blockhash)];
    await service.tickProof();
    expect(view(p.id)).toMatchObject({ payment: "accepted" });
    w.now += 30_000;
    await service.tickProof();
    expect(view(p.id)).toMatchObject({ payment: "expired", locksWallet: false });
    expect((await reserve()).status).toBe(200);
  });

  it("records the payment when the proof finds it in a block the status index missed", async () => {
    const p = await paidFor();
    const blockhash = store.get(p.id)?.blockhash as string;
    const withPayment = provider("first", blockhash);
    const original = withPayment.block;
    withPayment.block = async (slot, sigs, commitment) => {
      const block = await original(slot, sigs, commitment);
      return block && slot === 5050 ? { ...block, signatures: [p.signature] } : block;
    };
    w.proofs = [withPayment, provider("second", blockhash)];
    w.transactions.set(p.signature, { slot: 5050, meta: { err: null } });
    await service.tickOrigin();
    w.now += 151_000;
    await service.tickProof();
    expect(store.get(p.id)).toMatchObject({ payment: "paid", paidSlot: 5050 });
  });

  it("stays unknown, with the lock held and one alert, when no proof is possible", async () => {
    const p = await paidFor();
    w.proofs = [];
    w.now += 16 * 60_000;
    await service.tickProof();
    await service.tickHousekeeping();
    await service.tickHousekeeping();
    expect(view(p.id)).toMatchObject({ payment: "accepted", locksWallet: true });
    expect(w.alerts.filter((a) => a === "accepted-unknown").length).toBe(1);
  });

  it("gives four unresolved purchases one attempt each per round while the second provider is slow", async () => {
    const buyers = [ana, await newPlayer(), await newPlayer(), await newPlayer()];
    const purchases = [];
    for (const buyer of buyers) {
      purchases.push(await paidFor(buyer));
      w.now += 1000;
    }
    const hash = store.get(purchases[0].id)?.blockhash as string;
    const slow = async (): Promise<never> => {
      w.now += 20_000;
      throw new Error("timed out");
    };
    w.proofs = [provider("first", hash), { host: "second", finalizedSlot: slow, blocks: slow, block: slow }];
    for (const p of purchases) store.setOrigin(p.id, 5001, w.now);
    w.now += 151_000;
    const before = purchases.map((p) => store.get(p.id)?.proofNextAt);
    for (const _ of purchases) await service.tickProof();
    const tried = purchases.filter((p, i) => store.get(p.id)?.proofNextAt !== before[i]);
    expect(tried.map((p) => p.id)).toEqual(purchases.map((p) => p.id));
  });

  it("backs an incomplete proof off to ten minutes and no further, and starts again at 30 s after a restart", async () => {
    const p = await paidFor();
    store.setOrigin(p.id, 5001, w.now);
    w.proofs = [];
    const waits = async (prover: PurchaseService, tries: number) => {
      const gaps = [];
      for (let i = 0; i < tries; i++) {
        w.now = Math.max(w.now, store.get(p.id)?.proofNextAt as number);
        await prover.tickProof();
        gaps.push((store.get(p.id)?.proofNextAt as number) - w.now);
      }
      return gaps;
    };
    expect(await waits(service, 8)).toEqual([
      30_000, 60_000, 120_000, 240_000, 480_000, 600_000, 600_000, 600_000,
    ]);
    const restarted = createPurchaseService(deps(w, store));
    expect(await waits(restarted, 2)).toEqual([30_000, 60_000]);
  });

  it("proves a purchase as soon as its origin is found, however long the search took", async () => {
    const p = await paidFor();
    const hash = store.get(p.id)?.blockhash as string;
    const unreachable = async (): Promise<never> => {
      throw new Error("offline");
    };
    w.proofs = [{ host: "first", finalizedSlot: unreachable, blocks: unreachable, block: unreachable }];
    const firstDue = store.get(p.id)?.proofNextAt;
    for (let t = 0; t < 30 * 60_000; t += 5000) {
      await service.tickOrigin();
      await service.tickProof();
      w.now += 5000;
    }
    expect(store.get(p.id)).toMatchObject({ originSlot: null, proofNextAt: firstDue });
    w.proofs = [provider("first", hash), provider("second", hash)];
    await service.tickOrigin();
    expect(store.get(p.id)?.originSlot).toBe(5001);
    w.now += 5000;
    await service.tickProof();
    expect(view(p.id)).toMatchObject({ payment: "expired", locksWallet: false });
  });

  it("expires Ben's payment and releases his wallet while Ana's origin search is stalled", async () => {
    const anas = await paidFor();
    w.now += 1000;
    const ben = await newPlayer();
    const bens = await paidFor(ben);
    const hash = store.get(bens.id)?.blockhash as string;
    const anasHash = store.get(anas.id)?.blockhash as string;
    let answer = () => {};
    const stalled = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const first = provider("first", hash);
    w.proofs = [
      {
        ...first,
        block: async (slot, sigs, commitment) => {
          if (commitment !== "confirmed") return first.block(slot, sigs, commitment);
          await stalled;
          const block = await first.block(slot, sigs, commitment);
          return block && slot === 5000 ? { ...block, blockhash: anasHash } : block;
        },
      },
      provider("second", hash),
    ];
    store.setOrigin(bens.id, 5001, w.now);
    w.now += 151_000;
    const search = service.tickOrigin();
    await service.tickProof();
    expect(view(bens.id)).toMatchObject({ payment: "expired", locksWallet: false });
    expect(store.get(anas.id)).toMatchObject({ payment: "accepted", originSlot: null });
    answer();
    await search;
    expect(store.get(anas.id)?.originSlot).toBe(5000);
  });

  it("ends a slow origin search's turn after five seconds, resumes where it stopped, and reads a timed-out origin again", async () => {
    w.contextSlot = 5010;
    const p = await paidFor();
    const hash = store.get(p.id)?.blockhash as string;
    const first = provider("first", hash);
    const asked: number[] = [];
    let timeouts = 2;
    w.proofs = [
      {
        ...first,
        block: async (slot, sigs, commitment) => {
          asked.push(slot);
          if (slot === 5001 && timeouts-- > 0) {
            w.now += 20_000;
            throw new Error("timed out");
          }
          w.now += 2000;
          return first.block(slot, sigs, commitment);
        },
      },
      provider("second", hash),
    ];
    const turns: number[][] = [];
    while (store.get(p.id)?.originSlot === null && turns.length < 20) {
      const before = asked.length;
      await service.tickOrigin();
      turns.push(asked.slice(before));
      if (asked.length === before) w.now += 5000;
    }
    expect(turns).toEqual([
      [5012, 5011, 5010],
      [5009, 5008, 5007],
      [5006, 5005, 5004],
      [5003, 5002, 5001],
      [],
      [5001],
      [],
      [5001],
    ]);
    expect(store.get(p.id)?.originSlot).toBe(5001);
    w.now += 151_000;
    await service.tickProof();
    expect(view(p.id)).toMatchObject({ payment: "expired", locksWallet: false });
  });

  it("lets an origin search part-way through go before a purchase accepted after its last turn", async () => {
    w.contextSlot = 5010;
    const anas = await paidFor();
    const first = provider("first", store.get(anas.id)?.blockhash as string);
    const asked: number[] = [];
    w.proofs = [
      {
        ...first,
        block: async (slot, sigs, commitment) => {
          asked.push(slot);
          w.now += 2000;
          return first.block(slot, sigs, commitment);
        },
      },
    ];
    await service.tickOrigin();
    w.now += 1000;
    w.contextSlot = 5100;
    await paidFor(await newPlayer());
    await service.tickOrigin();
    expect(asked).toEqual(range(5007, 6).reverse());
  });

  it("leaves a purchase whose payment landed during its origin search as it is", async () => {
    const p = await paidFor();
    const first = provider("first", store.get(p.id)?.blockhash as string);
    let answer = () => {};
    const stalled = new Promise<void>((resolve) => {
      answer = resolve;
    });
    w.proofs = [
      {
        ...first,
        block: async (slot, sigs, commitment) => {
          await stalled;
          return first.block(slot, sigs, commitment);
        },
      },
    ];
    const search = service.tickOrigin();
    lands(p.signature);
    await service.tickChain();
    const paid = store.get(p.id);
    expect(paid).toMatchObject({ payment: "paid", originSlot: null });
    answer();
    await search;
    expect(store.get(p.id)).toMatchObject({ payment: "paid", originSlot: null, version: paid?.version });
  });
});

describe("what a browser is told", () => {
  it("lists only what the wallet signed for, with its network and wallet, and never the memo or the bytes", async () => {
    await reserved(ana, "laptop");
    const none = service.list(ana.address, undefined);
    expect(none.purchases).toEqual([]);
    const p = await paidFor(ana, "phone");
    const list = service.list(ana.address, undefined);
    expect(list).toMatchObject({ network: "devnet", wallet: ana.address });
    expect(Object.keys(list.purchases[0] as object).sort()).toEqual(
      [
        "acceptedAt",
        "chain",
        "createdAt",
        "id",
        "locksWallet",
        "network",
        "overdue",
        "packType",
        "payment",
        "revision",
        "signature",
        "updatedAt",
        "wallet",
      ].sort(),
    );
    expect(JSON.stringify(list)).not.toContain(p.memo);
    expect(list.seq).toBeGreaterThan(none.seq);
  });

  it("answers by id in every state, including an attempt that was cancelled", async () => {
    const r = await reserved();
    service.cancel({ id: r.id, holder: "phone", network: "devnet" });
    expect(service.byId(r.id)).toMatchObject({
      purchase: { id: r.id, hold: "cancelled", payment: "unsigned" },
    });
    expect(service.byId("0".repeat(32))).toBeUndefined();
  });
});

describe("operator commands", () => {
  const refundTx = (wallet: string, amount: number, mint = w.factory.template.usdcMint) => ({
    slot: 6000,
    meta: {
      err: null,
      preTokenBalances: [{ accountIndex: 2, mint, owner: wallet, uiTokenAmount: { amount: "1000000" } }],
      postTokenBalances: [
        { accountIndex: 2, mint, owner: wallet, uiTokenAmount: { amount: String(1_000_000 + amount) } },
      ],
    },
  });

  it("adopts a pack payment found on chain that the server never recorded, and opens it", async () => {
    const pack = await w.factory.build(ana.address);
    const signed = await signAs(ana, pack.transaction);
    const checked = await checkPackMessage(new Uint8Array(Buffer.from(signed, "base64")), w.factory.template);
    const landed = checked.ok ? checked.signature : "";
    w.raw.set(landed, { transaction: signed, slot: 7000, blockTime: 1_799_999_000, err: false });
    const result = await service.command({ id: "c1", action: "adopt", signature: landed });
    expect(result).toMatchObject({ ok: true });
    const [adopted] = service.list(ana.address, undefined).purchases;
    expect(adopted).toMatchObject({ payment: "paid", locksWallet: false, packType: null });
    const row = store.get((adopted as { id: string }).id);
    expect(row).toMatchObject({ memo: pack.memo, paidSlot: 7000, hold: "void", amount: 50_000_000 });
    delivers({ memo: pack.memo, wallet: ana.address });
    await service.tickOpen();
    await service.tickChain();
    expect(store.get((adopted as { id: string }).id)?.card).toBe("delivered");
    expect(await service.command({ id: "c1", action: "adopt", signature: landed })).toMatchObject({
      replay: true,
    });
    expect(await service.command({ id: "c2", action: "adopt", signature: landed })).toMatchObject({
      ok: true,
    });
    expect(service.list(ana.address, undefined).purchases.length).toBe(1);
  });

  it("adopting a payment the server issued and gave up on repairs that row instead of adding one", async () => {
    const r = await reserved();
    service.cancel({ id: r.id, holder: "phone", network: "devnet" });
    const signed = await signAs(ana, r.transaction);
    const signature = store.get(r.id)?.signature as string;
    w.raw.set(signature, { transaction: signed, slot: 7001, blockTime: 1_799_999_000, err: false });
    expect(await service.command({ id: "c3", action: "adopt", signature })).toMatchObject({ ok: true });
    expect(store.get(r.id)).toMatchObject({ payment: "paid", paidSlot: 7001, openFrom: w.now });
  });

  it("does not adopt a failed transaction, one that is not a pack payment, or one the chain does not have", async () => {
    const pack = await w.factory.build(ana.address);
    w.raw.set("failed", {
      transaction: await signAs(ana, pack.transaction),
      slot: 1,
      blockTime: 1,
      err: true,
    });
    const other = await (await packFactory()).build(ana.address);
    w.raw.set("stranger", {
      transaction: await signAs(ana, other.transaction),
      slot: 1,
      blockTime: 1,
      err: false,
    });
    for (const signature of ["failed", "stranger", "missing"]) {
      expect(await service.command({ id: `n-${signature}`, action: "adopt", signature })).toMatchObject({
        ok: false,
      });
    }
    expect(service.list(ana.address, undefined).purchases).toEqual([]);
  });

  it("records a refund only for a paid, undelivered Purchase, with a transaction that paid the amount back", async () => {
    const p = await paidFor();
    w.transactions.set("refund-1", refundTx(p.wallet, 50_000_000));
    w.transactions.set("refund-small", refundTx(p.wallet, 25_000_000));
    expect(
      await service.command({
        id: "r0",
        action: "refund",
        purchase: p.id,
        signature: "refund-1",
        note: "E5",
      }),
    ).toMatchObject({
      ok: false,
    });
    lands(p.signature);
    await service.tickChain();
    expect(
      await service.command({
        id: "r1",
        action: "refund",
        purchase: p.id,
        signature: "refund-small",
        note: "x",
      }),
    ).toMatchObject({ ok: false });
    expect(
      await service.command({ id: "r2", action: "refund", purchase: p.id, signature: "missing", note: "x" }),
    ).toMatchObject({ ok: false });
    expect(
      await service.command({
        id: "r3",
        action: "refund",
        purchase: p.id,
        signature: "refund-1",
        note: "seen in explorer",
      }),
    ).toMatchObject({ ok: true });
    expect(view(p.id)).toMatchObject({
      resolution: "refunded",
      resolutionSignature: "refund-1",
      locksWallet: false,
    });
    delivers(p);
    await service.tickOpen();
    expect(store.get(p.id)?.card).toBe("none");
  });

  it("writes off only an overdue Purchase, with a note", async () => {
    const p = await paidFor();
    lands(p.signature);
    await service.tickChain();
    expect(
      await service.command({ id: "w1", action: "write-off", purchase: p.id, note: "why" }),
    ).toMatchObject({ ok: false });
    w.now = T0 + OVERDUE_MS + 1000;
    await service.tickHousekeeping();
    expect(await service.command({ id: "w2", action: "write-off", purchase: p.id, note: "" })).toMatchObject({
      ok: false,
    });
    expect(
      await service.command({
        id: "w3",
        action: "write-off",
        purchase: p.id,
        note: "Collector Crypt never opened it",
      }),
    ).toMatchObject({ ok: true });
    expect(view(p.id)).toMatchObject({ resolution: "written-off" });
  });

  it("tells the operator when a write-off frees a wallet whose payment was never delivered or refunded", async () => {
    const p = await paidFor();
    lands(p.signature);
    await service.tickChain();
    w.now = T0 + OVERDUE_MS + 1000;
    await service.tickHousekeeping();
    expect(w.alerts).not.toContain("released-unresolved");
    await service.command({
      id: "w1",
      action: "write-off",
      purchase: p.id,
      note: "refund seen, signature lost",
    });

    expect(w.alerts.filter((event) => event === "released-unresolved")).toHaveLength(1);
    expect((await reserve()).status).toBe(200);
  });

  it("refuses a command it does not know", async () => {
    expect(await service.command({ id: "x1", action: "delete-everything" })).toMatchObject({ ok: false });
  });
});

describe("review round 1: money paths", () => {
  it("S2: two submits of the same bytes at once both get the accepted Purchase, never a refusal", async () => {
    const r = await reserved();
    const signed = await signAs(ana, r.transaction);
    const hash = store.get(r.id)?.messageHash as string;
    w.onValidCheck = () => {
      w.onValidCheck = undefined;
      w.validHashes = new Set();
      store.accept(hash, signed, true, w.now);
    };
    const reply = await service.submit({ signedTransaction: signed, network: "devnet" });
    expect(reply).toMatchObject({ status: 200, body: { purchase: { payment: "accepted" } } });
  });

  it("S4: a payment whose journal line cannot be written is not accepted and never forwarded", async () => {
    const r = await reserved();
    const signed = await signAs(ana, r.transaction);
    w.journalFails = true;
    expect(await service.submit({ signedTransaction: signed, network: "devnet" })).toMatchObject({
      status: 503,
      body: { retry: true },
    });
    expect(store.get(r.id)).toMatchObject({ payment: "unsigned", hold: "live" });
    await service.tickForward();
    expect(w.submits).toEqual([]);
    expect(w.alerts).toContain("journal-failed");
    w.journalFails = false;
    expect((await service.submit({ signedTransaction: signed, network: "devnet" })).status).toBe(202);
    expect(w.journal.length).toBe(1);
  });

  it("S1: a payment that lands by another road ends the wallet's other Holds", async () => {
    const laptop = await reserved(ana, "laptop");
    const phone = await reserved(ana, "phone");
    lands(store.get(phone.id)?.signature as string);
    await service.tickChain();
    expect(store.get(phone.id)?.payment).toBe("paid");
    expect(
      await service.submit({ signedTransaction: await signAs(ana, laptop.transaction), network: "devnet" }),
    ).toMatchObject({ status: 409, body: { code: "HOLD_OVER" } });
  });

  it("S23: with 300 payments in flight every one is read on every tick, in pages of at most 256", async () => {
    const signatures: string[] = [];
    for (let i = 0; i < 300; i++) {
      const r = store.reserve({
        wallet: `w${i}`,
        packType: "p",
        price: 1,
        attempt: `a${i}`,
        holderHash: `h${i}`,
        now: w.now,
      });
      if (r.kind !== "created") throw new Error("not created");
      const issued = {
        memo: `m${i}`,
        signature: `s${i}`,
        messageHash: `x${i}`,
        blockhash: `b${i}`,
        hintSlot: 1,
        unsignedTx: "u",
        amount: 1,
        mint: "mint",
        destination: "d",
      };
      store.issue(r.purchase.id, issued, w.now);
      store.accept(`x${i}`, "signed", true, w.now);
      signatures.push(`s${i}`);
    }
    w.statusCalls.length = 0;
    await service.tickChain();
    expect(w.statusCalls.map((page) => page.length)).toEqual([256, 44]);
    expect(w.statusCalls.flat()).toEqual(signatures);
  });

  it("S15: with more than 256 recent unsigned payments each is read in turn, none starved", async () => {
    for (let i = 0; i < 300; i++) {
      const r = store.reserve({
        wallet: `w${i}`,
        packType: "p",
        price: 1,
        attempt: `a${i}`,
        holderHash: `h${i}`,
        now: w.now,
      });
      if (r.kind !== "created") throw new Error("not created");
      const issued = {
        memo: `m${i}`,
        signature: `s${i}`,
        messageHash: `x${i}`,
        blockhash: `b${i}`,
        hintSlot: 1,
        unsignedTx: "u",
        amount: 1,
        mint: "mint",
        destination: "d",
      };
      store.issue(r.purchase.id, issued, w.now);
      store.cancel(r.purchase.id, `h${i}`, w.now);
    }
    await service.tickChain();
    w.now += 5000;
    await service.tickChain();
    expect(new Set(w.statusCalls.flat()).size).toBe(300);
  });

  it("S5: providers that prove different things do not make a payment expired", async () => {
    const p = await paidFor();
    const blockhash = store.get(p.id)?.blockhash as string;
    const chain = (host: string, originHash: string): ProofRpc => {
      const blocks = new Map<number, Block>();
      let previous: Block | undefined;
      for (let slot = 5000; slot < 5200; slot++) {
        const block: Block = {
          slot,
          blockhash: slot === 5001 ? originHash : `${host}-${slot}`,
          previousBlockhash: previous?.blockhash ?? "genesis",
          parentSlot: previous?.slot ?? slot - 1,
          blockHeight: 9000 + slot - 5000,
          signatures: [],
        };
        blocks.set(slot, block);
        previous = block;
      }
      return {
        host,
        finalizedSlot: async () => 5199,
        blocks: async (from, to) => [...blocks.keys()].filter((s) => s >= from && s <= to),
        block: async (slot) => blocks.get(slot),
      };
    };
    w.proofs = [chain("first", blockhash), chain("second", "some-other-hash")];
    await service.tickOrigin();
    w.now += 151_000;
    await service.tickProof();
    expect(store.get(p.id)).toMatchObject({ payment: "accepted", locksWallet: true });
  });
});

describe("review round 1: operator commands", () => {
  it("S11: moving USDC between the Player's own accounts is not a refund; a refund needs a note", async () => {
    const p = await paidFor();
    lands(p.signature);
    await service.tickChain();
    const mint = w.factory.template.usdcMint;
    const balance = (accountIndex: number, amount: string) => ({
      accountIndex,
      mint,
      owner: p.wallet,
      uiTokenAmount: { amount },
    });
    w.transactions.set("shuffle", {
      slot: 1,
      meta: {
        err: null,
        preTokenBalances: [balance(2, "50000000"), balance(3, "0")],
        postTokenBalances: [balance(2, "0"), balance(3, "50000000")],
      },
    });
    w.transactions.set("real", {
      slot: 1,
      meta: { err: null, preTokenBalances: [balance(2, "0")], postTokenBalances: [balance(2, "50000000")] },
    });
    expect(
      await service.command({ id: "f1", action: "refund", purchase: p.id, signature: "shuffle", note: "x" }),
    ).toMatchObject({ ok: false });
    expect(
      await service.command({ id: "f2", action: "refund", purchase: p.id, signature: "real" }),
    ).toMatchObject({ ok: false });
    expect(
      await service.command({
        id: "f3",
        action: "refund",
        purchase: p.id,
        signature: "real",
        note: "x",
        revision: 1,
      }),
    ).toMatchObject({ ok: false });
    expect(
      await service.command({ id: "f4", action: "refund", purchase: p.id, signature: "real", note: "seen" }),
    ).toMatchObject({ ok: true });
  });

  it("S12: delivers a Card by hand only from this Purchase's own delivery, and frees a disputed Purchase", async () => {
    const p = await paidFor();
    lands(p.signature);
    delivers(p, CARD_1, "send-1", "confirmed");
    await tickAll();
    delivers(p, CARD_2, "send-2", "confirmed");
    w.now += 61_000;
    await service.tickOpen();
    expect(store.get(p.id)?.openHold).toBe("different-card");
    w.transactions.set(
      "other",
      sendTransaction({
        memo: "cc-00000000-0000-4000-8000-000000000000",
        card: CARD_2,
        wallet: p.wallet,
        feePayer: w.factory.feePayer,
      }),
    );
    expect(
      await service.command({
        id: "d1",
        action: "deliver",
        purchase: p.id,
        signature: "other",
        card: CARD_2,
        name: "N",
      }),
    ).toMatchObject({ ok: false });
    expect(
      await service.command({
        id: "d2",
        action: "deliver",
        purchase: p.id,
        signature: "send-2",
        card: CARD_2,
        name: "The second Card",
      }),
    ).toMatchObject({ ok: true });
    expect(store.get(p.id)).toMatchObject({
      card: "delivered",
      cardAddress: CARD_2,
      openSignature: "send-2",
      locksWallet: false,
    });
  });

  it("S12: proves an accepted payment expired on a provider the operator names", async () => {
    const p = await paidFor();
    const blockhash = store.get(p.id)?.blockhash as string;
    const blocks = new Map<number, Block>();
    let previous: Block | undefined;
    for (let slot = 4990; slot < 5200; slot++) {
      const block: Block = {
        slot,
        blockhash: slot === 5001 ? blockhash : `h-${slot}`,
        previousBlockhash: previous?.blockhash ?? "genesis",
        parentSlot: previous?.slot ?? slot - 1,
        blockHeight: 9000 + slot - 4990,
        signatures: [],
      };
      blocks.set(slot, block);
      previous = block;
    }
    w.operatorRpc = {
      host: "archive",
      finalizedSlot: async () => 5199,
      blocks: async (from, to) => [...blocks.keys()].filter((s) => s >= from && s <= to),
      block: async (slot) => blocks.get(slot),
    };
    expect(
      await service.command({ id: "e1", action: "prove", purchase: p.id, rpcUrl: "https://archive.example" }),
    ).toMatchObject({ ok: true });
    expect(store.get(p.id)).toMatchObject({ payment: "expired", locksWallet: false });
  });
});

describe("review round 2", () => {
  const linear = (host: string, originHash: string, tailTag = host): ProofRpc => {
    const blocks = new Map<number, Block>();
    let previous: Block | undefined;
    for (let slot = 4990; slot < 5200; slot++) {
      const block: Block = {
        slot,
        blockhash: slot === 5001 ? originHash : slot > 5001 ? `${tailTag}-${slot}` : `shared-${slot}`,
        previousBlockhash: previous?.blockhash ?? "genesis",
        parentSlot: previous?.slot ?? slot - 1,
        blockHeight: 9000 + slot - 4990,
        signatures: [],
      };
      blocks.set(slot, block);
      previous = block;
    }
    return {
      host,
      finalizedSlot: async () => 5199,
      blocks: async (from, to) => [...blocks.keys()].filter((s) => s >= from && s <= to),
      block: async (slot) => blocks.get(slot),
    };
  };

  it("5: two providers whose runs end at different blocks have not proved the same thing", async () => {
    const p = await paidFor();
    const blockhash = store.get(p.id)?.blockhash as string;
    w.proofs = [linear("first", blockhash, "chain-a"), linear("second", blockhash, "chain-b")];
    await service.tickOrigin();
    w.now += 151_000;
    await service.tickProof();
    expect(store.get(p.id)?.payment).toBe("accepted");
    w.proofs = [linear("first", blockhash, "one-chain"), linear("second", blockhash, "one-chain")];
    w.now += 30_000;
    await service.tickProof();
    expect(store.get(p.id)?.payment).toBe("expired");
  });

  it("N1: where two providers are required, the operator's proof needs a second, different one that agrees", async () => {
    const p = await paidFor();
    const blockhash = store.get(p.id)?.blockhash as string;
    w.proofs = [linear("first", "not-this-hash"), linear("second", "not-this-hash")];
    w.operatorRpc = linear("archive", blockhash, "one-chain");
    expect(
      await service.command({ id: "v1", action: "prove", purchase: p.id, rpcUrl: "https://a.example" }),
    ).toMatchObject({ ok: false });
    expect(
      await service.command({
        id: "v2",
        action: "prove",
        purchase: p.id,
        rpcUrl: "https://a.example",
        rpcUrl2: "https://a.example/other",
      }),
    ).toMatchObject({ ok: false });
    expect(store.get(p.id)?.payment).toBe("accepted");
    expect(
      await service.command({
        id: "v3",
        action: "prove",
        purchase: p.id,
        rpcUrl: "https://a.example",
        rpcUrl2: "https://b.example",
      }),
    ).toMatchObject({ ok: true });
    expect(store.get(p.id)?.payment).toBe("expired");
  });

  it("round 3, M1: routine bookkeeping while the archive is read does not throw the operator's proof away", async () => {
    const p = await paidFor();
    const blockhash = store.get(p.id)?.blockhash as string;
    const archive = linear("archive", blockhash, "one-chain");
    const finalizedSlot = archive.finalizedSlot;
    archive.finalizedSlot = async () => {
      store.proofTried(p.id, w.now + 30_000, "no provider", w.now);
      store.forwarded(p.id, { nextAt: w.now + 2000, done: false }, w.now);
      return finalizedSlot();
    };
    w.operatorRpc = archive;
    expect(
      await service.command({ id: "m1", action: "prove", purchase: p.id, rpcUrl: "https://a.example" }),
    ).toMatchObject({ ok: true });
    expect(store.get(p.id)).toMatchObject({ payment: "expired", locksWallet: false });
  });

  it("round 3, M1: but a proof is thrown away when the payment itself moved meanwhile", async () => {
    const p = await paidFor();
    const blockhash = store.get(p.id)?.blockhash as string;
    const archive = linear("archive", blockhash, "one-chain");
    const finalizedSlot = archive.finalizedSlot;
    archive.finalizedSlot = async () => {
      store.observe(p.id, { seen: "finalized", err: false, contextSlot: 9, slot: 9 }, w.now);
      return finalizedSlot();
    };
    w.operatorRpc = archive;
    expect(
      await service.command({ id: "m2", action: "prove", purchase: p.id, rpcUrl: "https://a.example" }),
    ).toMatchObject({ ok: false });
    expect(store.get(p.id)?.payment).toBe("paid");
  });

  it("round 4, P1: a dispute that arrives while a refund is checked stops the refund", async () => {
    const p = await paidFor();
    lands(p.signature);
    delivers(p, CARD_1, "send-1", "confirmed");
    await service.tickChain();
    await service.tickOpen();
    const mint = w.factory.template.usdcMint;
    w.transactions.set("refund-p1", {
      slot: 1,
      meta: {
        err: null,
        preTokenBalances: [{ accountIndex: 2, mint, owner: p.wallet, uiTokenAmount: { amount: "0" } }],
        postTokenBalances: [
          { accountIndex: 2, mint, owner: p.wallet, uiTokenAmount: { amount: "50000000" } },
        ],
      },
    });
    const original = deps(w, store).chain.transaction;
    const racing = createPurchaseService({
      ...deps(w, store),
      chain: {
        ...deps(w, store).chain,
        transaction: async (signature, commitment) => {
          if (signature === "refund-p1") {
            const other = {
              address: CARD_2,
              name: "Another",
              imageUrl: undefined,
              rarity: undefined,
              insuredValue: undefined,
              openSignature: "send-2",
              awardJson: "{}",
            };
            expect(store.candidate(p.id, other, w.now)).toBe("conflict");
          }
          return original(signature, commitment);
        },
      },
    });
    expect(
      await racing.command({ id: "p1", action: "refund", purchase: p.id, signature: "refund-p1", note: "x" }),
    ).toMatchObject({ ok: false });
    expect(store.get(p.id)).toMatchObject({ resolution: null, openHold: "different-card" });
  });

  it("with the prover switched off for a live run, an accepted payment is left for the operator's prove", async () => {
    const p = await paidFor();
    const blockhash = store.get(p.id)?.blockhash as string;
    w.proofs = [linear("first", blockhash, "one-chain")];
    const off = createPurchaseService({ ...deps(w, store), proverOff: true });
    w.now += 200_000;
    await off.tickOrigin();
    await off.tickProof();
    expect(store.get(p.id)).toMatchObject({ payment: "accepted", originSlot: null });
    w.operatorRpc = linear("archive", blockhash, "one-chain");
    expect(
      await off.command({ id: "po", action: "prove", purchase: p.id, rpcUrl: "https://a.example" }),
    ).toMatchObject({ ok: true });
    expect(store.get(p.id)?.payment).toBe("expired");
  });

  it("P3: the overdue alert survives a crash between the flag and the sending, and is sent once", async () => {
    const p = await paidFor();
    lands(p.signature);
    await service.tickChain();
    w.now = T0 + OVERDUE_MS + 60_000;
    store.markOverdue(w.now);
    expect(w.alerts).not.toContain("paid-overdue");
    const restarted = createPurchaseService(deps(w, store));
    await restarted.tickHousekeeping();
    await restarted.tickHousekeeping();
    expect(w.alerts.filter((a) => a === "paid-overdue").length).toBe(1);
    expect(store.pendingAlerts()).toEqual([]);
  });

  it("P3: an alert whose sending throws stays pending and is tried again", async () => {
    const p = await paidFor();
    lands(p.signature);
    await service.tickChain();
    w.now = T0 + OVERDUE_MS + 60_000;
    let fail = true;
    const flaky = createPurchaseService({
      ...deps(w, store),
      alert: (event) => {
        if (fail && event === "paid-overdue") throw new Error("webhook down");
        w.alerts.push(event);
      },
    });
    await flaky.tickHousekeeping();
    expect(store.pendingAlerts().length).toBe(1);
    fail = false;
    await flaky.tickHousekeeping();
    expect(w.alerts.filter((a) => a === "paid-overdue").length).toBe(1);
    expect(store.pendingAlerts()).toEqual([]);
    expect(p.id).toBeTruthy();
  });

  it("round 3: prove honours a named revision, and the same host on another port is not a second provider", async () => {
    const p = await paidFor();
    const blockhash = store.get(p.id)?.blockhash as string;
    w.operatorRpc = linear("archive", blockhash, "one-chain");
    expect(
      await service.command({
        id: "m3",
        action: "prove",
        purchase: p.id,
        rpcUrl: "https://a.example",
        revision: 1,
      }),
    ).toMatchObject({ ok: false });
    w.proofs = [linear("first", "x"), linear("second", "x")];
    expect(
      await service.command({
        id: "m4",
        action: "prove",
        purchase: p.id,
        rpcUrl: "https://a.example:8899",
        rpcUrl2: "https://a.example:8900",
      }),
    ).toMatchObject({ ok: false });
    expect(store.get(p.id)?.payment).toBe("accepted");
  });

  it("N7: bytes for a Hold that already ended leave no line in the acceptance journal", async () => {
    const r = await reserved();
    const signed = await signAs(ana, r.transaction);
    service.cancel({ id: r.id, holder: "phone", network: "devnet" });
    for (let i = 0; i < 3; i++) {
      expect((await service.submit({ signedTransaction: signed, network: "devnet" })).status).toBe(409);
    }
    expect(w.journal).toEqual([]);
  });

  it("11: a balance the wallet already had is not a refund when the transaction comes without its balances before", async () => {
    const p = await paidFor();
    lands(p.signature);
    await service.tickChain();
    const mint = w.factory.template.usdcMint;
    w.transactions.set("no-pre", {
      slot: 1,
      meta: {
        err: null,
        postTokenBalances: [
          { accountIndex: 2, mint, owner: p.wallet, uiTokenAmount: { amount: "50000000" } },
        ],
      },
    });
    expect(
      await service.command({ id: "g1", action: "refund", purchase: p.id, signature: "no-pre", note: "x" }),
    ).toMatchObject({ ok: false });
  });

  it("11: a command checked against a Purchase that changed meanwhile changes nothing", async () => {
    const p = await paidFor();
    lands(p.signature);
    await service.tickChain();
    const mint = w.factory.template.usdcMint;
    const real = {
      slot: 1,
      meta: {
        err: null,
        preTokenBalances: [{ accountIndex: 2, mint, owner: p.wallet, uiTokenAmount: { amount: "0" } }],
        postTokenBalances: [
          { accountIndex: 2, mint, owner: p.wallet, uiTokenAmount: { amount: "50000000" } },
        ],
      },
    };
    w.transactions.set("real-refund", real);
    const original = deps(w, store).chain.transaction;
    const racing = createPurchaseService({
      ...deps(w, store),
      chain: {
        ...deps(w, store).chain,
        transaction: async (signature, commitment) => {
          if (signature === "real-refund") {
            store.candidate(
              p.id,
              {
                address: CARD_1,
                name: "A Card",
                imageUrl: undefined,
                rarity: undefined,
                insuredValue: undefined,
                openSignature: "send-late",
                awardJson: "{}",
              },
              w.now,
            );
          }
          return original(signature, commitment);
        },
      },
    });
    expect(
      await racing.command({
        id: "g2",
        action: "refund",
        purchase: p.id,
        signature: "real-refund",
        note: "x",
      }),
    ).toMatchObject({ ok: false });
    expect(store.get(p.id)?.resolution).toBeNull();
  });

  it("17: after a 5xx from Collector Crypt a new pack is not asked for again within 10 s", async () => {
    const p = await paidFor();
    lands(p.signature);
    await service.tickChain();
    w.open = async () => ({ status: 502, body: { error: "Bad gateway" } });
    await service.tickOpen();
    w.now += 5000;
    await service.tickOpen();
    expect(w.opens.length).toBe(1);
    w.now += 5000;
    await service.tickOpen();
    expect(w.opens.length).toBe(2);
    expect(p.id).toBeTruthy();
  });

  it("21: a Purchase a person resolved shows its resolution, not a Card that was only a candidate", async () => {
    const p = await paidFor();
    lands(p.signature);
    delivers(p, CARD_1, "send-1", "confirmed");
    await service.tickChain();
    await service.tickOpen();
    expect(view(p.id).card).toBeDefined();
    const mint = w.factory.template.usdcMint;
    w.transactions.set("refund-x", {
      slot: 1,
      meta: {
        err: null,
        preTokenBalances: [{ accountIndex: 2, mint, owner: p.wallet, uiTokenAmount: { amount: "0" } }],
        postTokenBalances: [
          { accountIndex: 2, mint, owner: p.wallet, uiTokenAmount: { amount: "50000000" } },
        ],
      },
    });
    expect(
      await service.command({ id: "h1", action: "refund", purchase: p.id, signature: "refund-x", note: "x" }),
    ).toMatchObject({ ok: true });
    expect(view(p.id)).toMatchObject({ resolution: "refunded" });
    expect(view(p.id).card).toBeUndefined();
  });
});

describe("a Pack paid by one transaction Kasor composed (a swap in front of the Pack's payment)", () => {
  const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
  const fromBase64 = (text: string) => new Uint8Array(Buffer.from(text, "base64"));

  async function composedFor(issued: string, player: KeyPairSigner = ana, unitPrice = 1000n) {
    const unsigned = composePackPayment({
      issued: fromBase64(issued),
      player: player.address,
      front: [],
      computeUnits: 100_000,
      unitPrice,
      lookupTables: {},
    });
    const signed = await signedBy(unsigned, [player]);
    return { signed: base64(signed), signature: getBase58Decoder().decode(signed.subarray(1, 65)) };
  }
  const submit = (signed: string, purchase?: string) =>
    service.submit({ signedTransaction: signed, network: "devnet", purchase });
  const TABLE = "jg9YrwYVak6zGAuNiM5cvZnhgFe4jDpGFUXR3UDa2Mi";
  /** Seed Vault's recompile: every account its table lists, the payment's own included, is loaded from the table. */
  async function recompiledFor(issued: string, player: KeyPairSigner = ana) {
    const unsigned = composePackPayment({
      issued: fromBase64(issued),
      player: player.address,
      front: [],
      computeUnits: 100_000,
      unitPrice: 1000n,
      lookupTables: {},
    });
    const transfer = issuedPayment(fromBase64(issued)).transfer;
    const entries = (transfer.accounts ?? []).map((a) => a.address).filter((a) => a !== player.address);
    w.tables.set(TABLE, entries);
    const message = decompileTransactionMessage(
      getCompiledTransactionMessageDecoder().decode(getTransactionDecoder().decode(unsigned).messageBytes),
    );
    const compressed = compressTransactionMessageUsingAddressLookupTables(message as never, {
      [address(TABLE)]: entries.map((a) => address(a)),
    });
    const signed = await signedBy(
      new Uint8Array(getTransactionEncoder().encode(compileTransaction(compressed as never))),
      [player],
    );
    return { signed: base64(signed), signature: getBase58Decoder().decode(signed.subarray(1, 65)) };
  }

  it("accepts one Seed Vault recompiled through a lookup table, reading the table from the chain, and sends it", async () => {
    const r = await reserved();
    const c = await recompiledFor(r.transaction);
    const s = await submit(c.signed, r.id);
    expect(s.status).toBe(202);
    expect(store.get(r.id)).toMatchObject({ payment: "accepted", signature: c.signature });
    await service.tickForward();
    expect(w.sent).toEqual([c.signed]);
  });

  it("waits, sending nothing, when the chain does not answer for the lookup table", async () => {
    const r = await reserved();
    const c = await recompiledFor(r.transaction);
    w.tablesDown = true;
    const s = await submit(c.signed, r.id);
    expect(s.status).toBe(503);
    expect(s.body).toMatchObject({ code: "TABLES", retry: true });
    expect(store.get(r.id)?.payment).toBe("unsigned");
    await service.tickForward();
    expect(w.sent).toEqual([]);
  });

  // Its table was deactivated and closed after the payment landed: the chain's own record of what it loaded still reads it.
  it("adopts a landed recompiled payment by the addresses the chain loaded for it, when its table is gone", async () => {
    const r = await reserved();
    const c = await recompiledFor(r.transaction);
    const entries = w.tables.get(TABLE) ?? [];
    w.tables.clear();
    // what the chain records: each lookup's writable loads in its order, then its read-only loads
    const message = getCompiledTransactionMessageDecoder().decode(
      getTransactionDecoder().decode(fromBase64(c.signed)).messageBytes,
    );
    if (message.version !== 0) throw new Error("a recompiled payment is a version 0 message");
    const [lookup] = message.addressTableLookups ?? [];
    const loaded = {
      writable: (lookup?.writableIndexes ?? []).map((i) => entries[i] as string),
      readonly: (lookup?.readonlyIndexes ?? []).map((i) => entries[i] as string),
    };
    w.raw.set(c.signature, {
      transaction: c.signed,
      slot: 7000,
      blockTime: 1_799_999_000,
      err: false,
      loaded,
    });
    const result = await service.command({ id: "c1", action: "adopt", signature: c.signature });
    expect(result).toMatchObject({ ok: true });
    expect(store.get(r.id)).toMatchObject({ signature: c.signature, payment: "paid" });
  });

  it("adopts onto its reservation a landed payment Seed Vault recompiled through a lookup table", async () => {
    const r = await reserved();
    const c = await recompiledFor(r.transaction);
    w.raw.set(c.signature, { transaction: c.signed, slot: 7000, blockTime: 1_799_999_000, err: false });
    expect(await service.command({ id: "c1", action: "adopt", signature: c.signature })).toMatchObject({
      ok: true,
    });
    expect(store.get(r.id)).toMatchObject({ signature: c.signature, payment: "paid", paidSlot: 7000 });
  });

  it("accepts it for its reservation, sends it to the chain itself and never to the vault, then opens the Pack", async () => {
    const r = await reserved();
    const issuedSignature = store.get(r.id)?.signature;
    const c = await composedFor(r.transaction);
    const s = await submit(c.signed, r.id);
    expect(s.status).toBe(202);
    expect(store.get(r.id)).toMatchObject({
      payment: "accepted",
      hold: "used",
      signature: c.signature,
      blockhash: issuedPayment(fromBase64(r.transaction)).blockhash,
      hintSlot: 5000,
      signedTx: c.signed,
    });
    expect(c.signature).not.toBe(issuedSignature);
    expect(w.journal).toHaveLength(1);
    expect(w.journal[0]).toContain(c.signature);

    for (let i = 0; i < 8; i++) {
      w.now += 60_000;
      await service.tickForward();
    }
    expect(w.submits).toEqual([]);
    expect(w.sent.length).toBeGreaterThan(0);
    expect(new Set(w.sent)).toEqual(new Set([c.signed]));
    expect(store.get(r.id)?.forwardDone).toBe(true);

    const p = store.get(r.id) as { memo: string; wallet: string };
    lands(c.signature);
    const { card } = delivers(p);
    await tickAll();
    expect(view(r.id)).toMatchObject({ payment: "paid", card: { address: card, final: true } });
    expect(w.opens).toEqual([p.memo]);
    expect(w.alerts).toEqual([]);
  });

  it("answers the same signed transaction again with the Purchase, and sends nothing twice over", async () => {
    const r = await reserved();
    const c = await composedFor(r.transaction);
    expect((await submit(c.signed, r.id)).status).toBe(202);
    const again = await submit(c.signed, r.id);
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ purchase: { id: r.id, payment: "accepted" } });
    expect(w.journal).toHaveLength(1);
  });

  it("after it, refuses the vault's own payment for the same Pack: one Pack is never paid twice", async () => {
    const r = await reserved();
    const c = await composedFor(r.transaction);
    expect((await submit(c.signed, r.id)).status).toBe(202);
    const theirs = await signAs(ana, r.transaction);
    expect(await submit(theirs)).toMatchObject({ status: 400, body: { code: "UNKNOWN_TRANSACTION" } });
    expect(await submit(theirs, r.id)).toMatchObject({
      status: 409,
      body: { code: "ALREADY_SIGNED", retry: false },
    });
    await service.tickForward();
    expect(w.sent).toEqual([c.signed]);
    expect(w.submits).toEqual([]);
    expect(store.get(r.id)?.signature).toBe(c.signature);
  });

  it("after the vault's own payment was accepted, refuses a composed one for the same Pack", async () => {
    const r = await reserved();
    const theirs = await signAs(ana, r.transaction);
    expect((await submit(theirs)).status).toBe(202);
    const c = await composedFor(r.transaction);
    const reply = await submit(c.signed, r.id);
    expect(reply.status).toBe(409);
    expect(reply.body).toMatchObject({ code: "ALREADY_SIGNED", retry: false });
    expect(store.get(r.id)?.signedTx).toBe(theirs);
    expect(w.journal).toHaveLength(1);
  });

  it("refuses another wallet's payment for another reservation's Pack", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const r = await reserved();
    const ben = await newPlayer();
    const other = await reserved(ben);
    const wrongPack = await composedFor(other.transaction, ben);
    const a = await submit(wrongPack.signed, r.id);
    expect(a.status).toBe(409);
    expect(a.body).toMatchObject({ code: "NOT_THIS_PAYMENT", check: "signers", retry: false });
    // the operator reads which check refused it in the server's log
    expect(warn.mock.calls.map(([line]) => JSON.parse(String(line)))).toContainEqual(
      expect.objectContaining({
        msg: "payment-not-sent",
        purchase: r.id,
        code: "NOT_THIS_PAYMENT",
        check: "signers",
      }),
    );
    expect(store.get(r.id)).toMatchObject({ payment: "unsigned", hold: "live" });
    expect(w.journal).toEqual([]);
    await service.tickForward();
    expect(w.sent).toEqual([]);
  });

  it("refuses one with no reservation named, or a reservation it does not hold", async () => {
    const r = await reserved();
    const c = await composedFor(r.transaction);
    expect(await submit(c.signed)).toMatchObject({ status: 400, body: { code: "UNKNOWN_TRANSACTION" } });
    expect(await submit(c.signed, "f".repeat(32))).toMatchObject({
      status: 400,
      body: { code: "UNKNOWN_TRANSACTION" },
    });
    expect(store.get(r.id)?.payment).toBe("unsigned");
  });

  it("refuses one whose blockhash has expired, and waits when the chain cannot say", async () => {
    const r = await reserved();
    const c = await composedFor(r.transaction);
    w.validHashes = new Set();
    const expired = await submit(c.signed, r.id);
    expect(expired.status).toBe(409);
    expect(expired.body).toMatchObject({ code: "EXPIRED_BYTES", retry: false });

    const down = createPurchaseService({
      ...deps(w, store),
      chain: {
        ...deps(w, store).chain,
        blockhashValid: async () => {
          throw new Error("rpc down");
        },
      },
    });
    const waiting = await down.submit({ signedTransaction: c.signed, network: "devnet", purchase: r.id });
    expect(waiting.status).toBe(503);
    expect(waiting.body).toMatchObject({ code: "BLOCKHASH", retry: true });
    expect(store.get(r.id)?.payment).toBe("unsigned");
    expect(w.journal).toEqual([]);
  });

  it("when the swap in front fails the whole transaction fails: the Pack is not paid, never opened, and Rip is free again", async () => {
    const r = await reserved();
    const c = await composedFor(r.transaction);
    expect((await submit(c.signed, r.id)).status).toBe(202);
    await service.tickForward();
    lands(c.signature, "finalized", true);
    await service.tickChain();
    await service.tickOpen();
    expect(view(r.id)).toMatchObject({ payment: "failed", locksWallet: false });
    expect(w.opens).toEqual([]);
    expect((await reserve()).status).toBe(200);
  });

  it("of two different composed payments for one reservation, records and sends only the first", async () => {
    const r = await reserved();
    const first = await composedFor(r.transaction);
    const second = await composedFor(r.transaction, ana, 2000n);
    expect(second.signature).not.toBe(first.signature);
    // the second arrives while the first waits on the chain's reading of its blockhash
    let racing: Promise<unknown> | undefined;
    w.onValidCheck = () => {
      w.onValidCheck = undefined;
      racing = submit(second.signed, r.id);
    };
    const [a, b] = [await submit(first.signed, r.id), await racing];
    const accepted = [a, b].filter((reply) => (reply as { status: number }).status === 202);
    expect(accepted).toHaveLength(1);
    expect(w.journal).toHaveLength(1);
    const kept = store.get(r.id)?.signature as string;
    expect(w.journal[0]).toContain(kept);
    await service.tickForward();
    expect(w.sent).toEqual([store.get(r.id)?.signedTx]);
  });

  it("adopts a composed payment found on chain that the record does not hold, and opens it", async () => {
    const pack = await w.factory.build(ana.address);
    const c = await composedFor(pack.transaction);
    w.raw.set(c.signature, { transaction: c.signed, slot: 7000, blockTime: 1_799_999_000, err: false });
    expect(await service.command({ id: "c1", action: "adopt", signature: c.signature })).toMatchObject({
      ok: true,
    });
    const [adopted] = service.list(ana.address, undefined).purchases as { id: string }[];
    expect(store.get(adopted?.id as string)).toMatchObject({
      memo: pack.memo,
      signature: c.signature,
      payment: "paid",
      paidSlot: 7000,
      amount: 50_000_000,
    });
    delivers({ memo: pack.memo, wallet: ana.address });
    await service.tickOpen();
    await service.tickChain();
    expect(store.get(adopted?.id as string)?.card).toBe("delivered");
  });

  // The record was restored from before the payment was accepted, or the server stopped between the two: the
  // reservation is still unsigned and its payment is finalized on chain.
  it("adopts a landed composed payment onto its own reservation, still unsigned in the record", async () => {
    const r = await reserved();
    const c = await composedFor(r.transaction);
    w.raw.set(c.signature, { transaction: c.signed, slot: 7000, blockTime: 1_799_999_000, err: false });
    expect(await service.command({ id: "c1", action: "adopt", signature: c.signature })).toMatchObject({
      ok: true,
    });
    expect(store.get(r.id)).toMatchObject({ signature: c.signature, payment: "paid", paidSlot: 7000 });
    expect(service.list(ana.address, undefined).purchases).toHaveLength(1);
  });

  // Ana sends her own transaction with her reservation's memo and one micro-USDC, then asks support to adopt it.
  it("will not adopt onto a reservation a composed payment that pays less than the issued one", async () => {
    const r = await reserved();
    const issued = issuedPayment(fromBase64(r.transaction));
    const short = new Uint8Array(issued.transfer.data as Uint8Array);
    new DataView(short.buffer).setBigUint64(1, 1n, true);
    const message = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(ana.address, m),
      (m) =>
        setTransactionMessageLifetimeUsingBlockhash(
          { blockhash: issued.blockhash as Blockhash, lastValidBlockHeight: 0n },
          m,
        ),
      (m) =>
        appendTransactionMessageInstructions(
          [
            issued.memo,
            {
              ...issued.transfer,
              data: short,
              accounts: issued.transfer.accounts?.map((a, i) =>
                i === 3 ? { ...a, role: AccountRole.WRITABLE_SIGNER } : a,
              ),
            },
          ],
          m,
        ),
    );
    const signed = await signedBy(
      new Uint8Array(getTransactionEncoder().encode(compileTransaction(message))),
      [ana],
    );
    const signature = getBase58Decoder().decode(signed.subarray(1, 65));
    w.raw.set(signature, { transaction: base64(signed), slot: 7000, blockTime: 1_799_999_000, err: false });
    expect(await service.command({ id: "c1", action: "adopt", signature })).toMatchObject({
      ok: false,
      message: expect.stringMatching(/not the payment issued for purchase/),
    });
    expect(store.get(r.id)).toMatchObject({ payment: "unsigned" });
  });

  it("will not adopt a composed payment onto a reservation already paid another way", async () => {
    const r = await reserved();
    const first = await composedFor(r.transaction);
    const second = await composedFor(r.transaction, ana, 2000n);
    expect((await submit(first.signed, r.id)).status).toBe(202);
    w.raw.set(second.signature, {
      transaction: second.signed,
      slot: 7000,
      blockTime: 1_799_999_000,
      err: false,
    });
    expect(await service.command({ id: "c1", action: "adopt", signature: second.signature })).toMatchObject({
      ok: false,
      message: expect.stringMatching(/already holds this Pack's memo/),
    });
    expect(store.get(r.id)?.signature).toBe(first.signature);
  });

  it("refuses one after the reservation's hold has ended", async () => {
    const r = await reserved();
    const c = await composedFor(r.transaction);
    w.now += HOLD_MS + 1;
    const reply = await submit(c.signed, r.id);
    expect(reply.status).toBe(409);
    expect(reply.body).toMatchObject({ code: "HOLD_OVER", retry: false });
    expect(w.journal).toEqual([]);
  });
});
