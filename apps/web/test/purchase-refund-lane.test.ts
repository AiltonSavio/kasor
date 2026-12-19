import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { REFUND_BY_MS, REFUND_FROM_MS } from "@/lib/packWait";
import { type RefundMode, refundMode } from "@/server/purchases/refund";
import { createPurchaseService, type PurchaseDeps, type PurchaseService } from "@/server/purchases/service";
import { openPurchaseStore, type PurchaseStore } from "@/server/purchases/store";

const ANA = "AnaAnaAnaAnaAnaAnaAnaAnaAnaAnaAnaAnaAnaAna11";
const BEN = "BenBenBenBenBenBenBenBenBenBenBenBenBenBen11";
const T0 = 1_800_000_000_000;
const PRICE = 25_000_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

let dir: string;
let store: PurchaseStore;
let service: PurchaseService;
let now: number;
let asked: string[];
let answers: Map<string, unknown>;
let transactions: Map<string, unknown>;
let alerts: string[];
let refunds: RefundMode;
let n = 0;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "refunds-"));
  store = openPurchaseStore({ file: join(dir, "purchases.sqlite"), network: "devnet" });
  now = T0;
  asked = [];
  answers = new Map();
  transactions = new Map();
  alerts = [];
  refunds = "record";
  const deps = {
    store,
    template: { feePayer: "fee", usdcMint: "usdc", treasuries: ["Treasury"] },
    now: () => now,
    priceOf: async () => PRICE,
    alert: (event: string) => alerts.push(event),
    journal: () => {},
    get refunds() {
      return refunds;
    },
    cc: {
      generatePack: async () => ({ status: 500, body: {} }),
      submit: async () => ({ status: 500, body: {} }),
      openPack: async () => ({ status: 500, body: {} }),
      packStatus: async (memo: string) => {
        asked.push(memo);
        const body = answers.get(memo);
        return body === undefined ? { status: 503, body: {} } : { status: 200, body };
      },
    },
    chain: {
      blockhashValid: async () => undefined,
      lookupTables: async () => ({}),
      statuses: async () => undefined,
      send: async () => {},
      transaction: async (signature: string) => transactions.get(signature) ?? null,
      rawTransaction: async () => null,
      proofRpcs: () => [],
      proofRpcFor: () => {
        throw new Error("unused");
      },
    },
  } satisfies PurchaseDeps;
  service = createPurchaseService(deps);
});
afterEach(() => {
  vi.restoreAllMocks();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

/** Ana's $25 Pack, paid on chain at T0 and never opened. */
function paid(wallet = ANA) {
  const r = store.reserve({
    wallet,
    packType: "onepiece_25",
    price: PRICE,
    attempt: `attempt-${++n}`,
    holderHash: `tab-${n}`,
    now: T0,
  });
  if (r.kind !== "created") throw new Error(`reserve gave ${r.kind}`);
  store.issue(
    r.purchase.id,
    {
      memo: `cc-${n}`,
      signature: `payment-${n}`,
      messageHash: `hash-${n}`,
      blockhash: `blockhash-${n}`,
      hintSlot: 1000,
      unsignedTx: `unsigned-${n}`,
      amount: PRICE,
      mint: "usdc",
      destination: "Treasury",
    },
    T0,
  );
  store.accept(`hash-${n}`, "signed", true, T0 + 1000);
  store.observe(r.purchase.id, { seen: "finalized", err: false, contextSlot: 2000, slot: 1990 }, T0 + 2000);
  return { id: r.purchase.id, memo: `cc-${n}`, payment: `payment-${n}`, wallet };
}

const balance = (accountIndex: number, owner: string, amount: number) => ({
  accountIndex,
  owner,
  mint: "usdc",
  uiTokenAmount: { amount: String(amount) },
});
/** Collector Crypt's account pays the Pack's price back into the buyer's token account. */
function refundOnChain(signature: string, wallet = ANA, signer = "Gacha") {
  transactions.set(signature, {
    slot: 9000,
    transaction: {
      message: {
        accountKeys: [
          { pubkey: signer, signer: true },
          { pubkey: "Treasury", signer: false },
          { pubkey: "AnaUsdc", signer: false },
        ],
      },
    },
    meta: {
      err: null,
      logMessages: [],
      preTokenBalances: [balance(1, "Gacha", 900_000_000), balance(2, wallet, 0)],
      postTokenBalances: [balance(1, "Gacha", 900_000_000 - PRICE), balance(2, wallet, PRICE)],
    },
  });
}
function refundedSays(p: ReturnType<typeof paid>, refund: string) {
  answers.set(p.memo, {
    memo: p.memo,
    pack: {
      wallet: p.wallet,
      transaction_signature: p.payment,
      status: "confirmed",
      refunded: true,
      refund_transaction_signature: refund,
    },
  });
}
const pendingAlerts = () => store.pendingAlerts().map((a) => a.event);

it("records the refund Collector Crypt names once the chain shows Ana was paid back, and sells her the Pack again", async () => {
  const p = paid();
  refundedSays(p, "refund-1");
  refundOnChain("refund-1");
  now = T0 + REFUND_FROM_MS;

  await service.tickRefunds();

  expect(store.get(p.id)).toMatchObject({ resolution: "refunded", resolutionSignature: "refund-1" });
  expect(
    store.reserve({
      wallet: ANA,
      packType: "onepiece_25",
      price: PRICE,
      attempt: "again",
      holderHash: "tab-again",
      now,
    }),
  ).toMatchObject({ kind: "created" });
});

it("by default only names a proven refund to the operator, and leaves the purchase as it is", async () => {
  const p = paid();
  refundedSays(p, "refund-1");
  refundOnChain("refund-1");
  now = T0 + REFUND_FROM_MS;
  refunds = refundMode(undefined);

  await service.tickRefunds();
  await service.tickHousekeeping();

  expect(refunds).toBe("report");
  expect(store.get(p.id)?.resolution).toBeNull();
  expect(alerts.filter((a) => a.startsWith("refund"))).toEqual(["refund-found"]);
});

it("records a refund only when the lane is set to record, and stops with it off", () => {
  expect([refundMode("record"), refundMode("off"), refundMode("yes"), refundMode("")]).toEqual([
    "record",
    "off",
    "report",
    "report",
  ]);
});

it("sends each Pack one refund alert: a reported refund is not followed by a missing one", async () => {
  const p = paid();
  refundedSays(p, "refund-1");
  refundOnChain("refund-1");
  refunds = "report";
  for (now = T0 + REFUND_FROM_MS; now < T0 + REFUND_BY_MS + 24 * HOUR + 20 * MINUTE; now += 10 * MINUTE) {
    await service.tickRefunds();
    await service.tickHousekeeping();
  }

  expect(alerts.filter((a) => a.startsWith("refund"))).toEqual(["refund-found"]);
  expect(store.get(p.id)?.resolution).toBeNull();
});

it("sends one unproven alert for a Pack however often it is asked", async () => {
  paid();
  const p = store.unfinished()[0];
  refundedSays({ id: p.id, memo: p.memo ?? "", payment: p.signature ?? "", wallet: ANA }, "swap-1");
  refundOnChain("swap-1", ANA, ANA);
  for (now = T0 + REFUND_FROM_MS; now < T0 + REFUND_BY_MS + 24 * HOUR + 20 * MINUTE; now += 10 * MINUTE) {
    await service.tickRefunds();
    await service.tickHousekeeping();
  }

  expect(alerts.filter((a) => a.startsWith("refund"))).toEqual(["refund-unproven"]);
});

it("does not ask before Collector Crypt's refund run can have paid her", async () => {
  paid();
  now = T0 + REFUND_FROM_MS - 1;

  await service.tickRefunds();

  expect(asked).toEqual([]);
});

it("asks again only ten minutes after Collector Crypt said not yet", async () => {
  const p = paid();
  answers.set(p.memo, {
    memo: p.memo,
    pack: { wallet: ANA, transaction_signature: p.payment, refunded: null },
  });
  now = T0 + REFUND_FROM_MS;

  await service.tickRefunds();
  now += 9 * MINUTE;
  await service.tickRefunds();
  now += MINUTE;
  await service.tickRefunds();

  expect(asked).toEqual([p.memo, p.memo]);
  expect(store.get(p.id)?.resolution).toBeNull();
  expect(pendingAlerts()).toEqual([]);
});

it("waits without a word while the named refund is not finalized on chain yet", async () => {
  const p = paid();
  refundedSays(p, "refund-1");
  now = T0 + REFUND_FROM_MS;

  await service.tickRefunds();

  expect(store.get(p.id)?.resolution).toBeNull();
  expect(pendingAlerts()).toEqual([]);
});

it("records nothing and tells the operator when the named transaction is not a refund to her", async () => {
  const p = paid();
  refundedSays(p, "swap-1");
  refundOnChain("swap-1", ANA, ANA);
  now = T0 + REFUND_FROM_MS;

  await service.tickRefunds();
  await service.tickHousekeeping();

  expect(store.get(p.id)?.resolution).toBeNull();
  expect(alerts).toContain("refund-unproven");
});

it("never records a refund while her Pack is being opened", async () => {
  const p = paid();
  refundedSays(p, "refund-1");
  refundOnChain("refund-1");
  now = T0 + REFUND_FROM_MS;
  store.openStarted(p.id, now);

  await service.tickRefunds();

  expect(asked).toEqual([]);
  expect(store.refundedByVault(p.id, "refund-1", now)).toBe("card");
  expect(store.get(p.id)?.resolution).toBeNull();
});

it("never records a refund once a Card is on its way to her", async () => {
  const p = paid();
  store.candidate(
    p.id,
    {
      address: "Card1",
      openSignature: "send-1",
      name: "Glimmer Otter",
      imageUrl: undefined,
      rarity: undefined,
      insuredValue: undefined,
      awardJson: "{}",
    },
    T0 + HOUR,
  );

  expect(store.refundedByVault(p.id, "refund-1", T0 + REFUND_FROM_MS)).toBe("card");
  expect(store.get(p.id)?.resolution).toBeNull();
});

it("records one transaction as the refund of one purchase only, and tells the operator about the other", async () => {
  const ana = paid(ANA);
  const ben = paid(BEN);
  refundedSays(ana, "refund-1");
  refundedSays(ben, "refund-1");
  // one transaction that pays both of them back
  transactions.set("refund-1", {
    slot: 9000,
    transaction: {
      message: {
        accountKeys: [
          { pubkey: "Gacha", signer: true },
          { pubkey: "Treasury", signer: false },
          { pubkey: "AnaUsdc", signer: false },
          { pubkey: "BenUsdc", signer: false },
        ],
      },
    },
    meta: {
      err: null,
      logMessages: [],
      preTokenBalances: [balance(1, "Gacha", 900_000_000), balance(2, ANA, 0), balance(3, BEN, 0)],
      postTokenBalances: [
        balance(1, "Gacha", 900_000_000 - 2 * PRICE),
        balance(2, ANA, PRICE),
        balance(3, BEN, PRICE),
      ],
    },
  });
  now = T0 + REFUND_FROM_MS;

  await service.tickRefunds();
  await service.tickHousekeeping();

  expect([store.get(ana.id)?.resolution, store.get(ben.id)?.resolution]).toEqual(["refunded", null]);
  expect(alerts).toContain("refund-unproven");
});

it("tells the operator at once when the purchase file refuses to record a proven refund", async () => {
  const p = paid();
  refundedSays(p, "refund-1");
  refundOnChain("refund-1");
  now = T0 + REFUND_FROM_MS;
  vi.spyOn(store, "refundedByVault").mockImplementation(() => {
    throw new Error("SQLITE_BUSY");
  });

  await service.tickRefunds();

  expect(alerts).toEqual(["refund-unproven"]);
  expect(store.get(p.id)?.resolution).toBeNull();
});

it("stops asking a day after the refund was due, and tells the operator once", async () => {
  const p = paid();
  now = T0 + REFUND_BY_MS + 24 * HOUR + 1;

  await service.tickRefunds();
  await service.tickHousekeeping();
  await service.tickHousekeeping();

  expect(asked).toEqual([]);
  expect(alerts.filter((a) => a === "refund-missing")).toHaveLength(1);
  expect(store.get(p.id)?.resolution).toBeNull();
});

it("asks nothing with the refund lane switched off", async () => {
  paid();
  refunds = "off";
  now = T0 + REFUND_FROM_MS;

  await service.tickRefunds();

  expect(asked).toEqual([]);
});
